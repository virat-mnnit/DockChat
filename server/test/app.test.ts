import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { io, type Socket } from 'socket.io-client';

process.env.DATA_FILE = '';
process.env.NODE_ENV = 'test';
for (const key of ['MONGODB_URI', 'REDIS_URL', 'GEMINI_API_KEY', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET']) delete process.env[key];
Object.assign(process.env, { GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', PUBLIC_URL: 'http://app.test' });
const { createApp } = await import('../src/app.ts');
const { parseReply } = await import('../src/ai.ts');

let app: Awaited<ReturnType<typeof createApp>>;
let url: string;
beforeAll(async () => {
    app = await createApp();
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(() => app.close());

async function call(path: string, options: { token?: string; method?: string; body?: unknown; cookie?: string; csrf?: boolean } = {}) {
    const res = await fetch(`${url}/api${path}`, {
        method: options.method ?? (options.body ? 'POST' : 'GET'),
        headers: {
            'content-type': 'application/json',
            ...(options.token && { authorization: `Bearer ${options.token}` }),
            ...(options.cookie && { cookie: options.cookie }),
            ...(options.csrf !== false && { 'x-dockchat': '1' }),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null, cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
async function register(email: string) {
    const res = await call('/auth/register', { body: { email, name: email.split('@')[0], password: 'password-123' } });
    return { token: res.data.accessToken as string, cookie: res.cookie! };
}
function connect(token: string): Promise<Socket> {
    const socket = io(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    return new Promise((resolve, reject) => {
        socket.once('connect', () => resolve(socket));
        socket.once('connect_error', reject);
    });
}
const emit = (socket: Socket, event: string, payload: unknown) => socket.timeout(3000).emitWithAck(event, payload);
const next = (socket: Socket, event: string) => new Promise<any>(resolve => socket.once(event, resolve));

it('rotates refresh tokens, requires the CSRF header and revokes on logout', async () => {
    const user = await register('session@example.com');
    expect((await call('/auth/refresh', { method: 'POST', cookie: user.cookie, csrf: false })).status).toBe(403);
    const refreshed = await call('/auth/refresh', { method: 'POST', cookie: user.cookie });
    expect(refreshed.status).toBe(200);
    expect(refreshed.cookie).not.toBe(user.cookie);
    await call('/auth/logout', { method: 'POST', cookie: refreshed.cookie });
    expect((await call('/projects', { token: user.token })).status).toBe(401);
    expect((await call('/projects', { token: refreshed.data.accessToken })).status).toBe(401);
});

it('enforces membership and roles on REST and sockets, and survives bad input', async () => {
    const owner = await register('owner@example.com');
    const other = await register('other@example.com');
    const project = (await call('/projects', { token: owner.token, body: { name: 'Secret' } })).data;
    const base = `/projects/${project.id}`;
    const write = { path: 'a.js', content: 'x', baseVersion: 0 };

    expect((await call(base, { token: other.token })).status).toBe(404);
    expect((await call(`${base}/files`, { token: other.token, method: 'PUT', body: write })).status).toBe(404);
    const socket = await connect(other.token);
    expect(await emit(socket, 'project:join', { projectId: project.id })).toMatchObject({ ok: false });

    await call(`${base}/members`, { token: owner.token, method: 'PUT', body: { email: 'other@example.com', role: 'viewer' } });
    expect((await call(base, { token: other.token })).status).toBe(200);
    expect((await call(`${base}/files`, { token: other.token, method: 'PUT', body: write })).status).toBe(403);
    expect(await emit(socket, 'message:send', { projectId: project.id, clientId: 'c1', text: 'hi' })).toMatchObject({ ok: false });

    for (const bad of [null, {}, { projectId: 5 }, 'text']) {
        expect(await emit(socket, 'message:send', bad)).toMatchObject({ ok: false });
    }
    socket.emit('message:send'); // no payload, no ack
    expect((await call('/health')).status).toBe(200);
    socket.close();
});

it('saves messages once, streams AI, and applies proposals only when accepted', async () => {
    const owner = await register('builder@example.com');
    const project = (await call('/projects', { token: owner.token, body: { name: 'Build' } })).data;
    const base = `/projects/${project.id}`;
    const socket = await connect(owner.token);
    await emit(socket, 'project:join', { projectId: project.id });

    const send = { projectId: project.id, clientId: 'm1', text: '@ai create a server' };
    const reply = next(socket, 'message:new');
    const first = await emit(socket, 'message:send', send);
    const retry = await emit(socket, 'message:send', send);
    expect(retry.data.message.id).toBe(first.data.message.id);

    const ai = await reply;
    expect(ai.kind).toBe('ai');
    expect(ai.proposal.files.map((f: { path: string }) => f.path)).toEqual(['index.js', 'package.json']);
    expect((await call(`${base}/files`, { token: owner.token })).data).toEqual([]);

    const accept = () => call(`${base}/proposals/${ai.id}/accept`, { token: owner.token, method: 'POST' });
    expect((await accept()).status).toBe(204);
    expect((await accept()).status).toBe(409);
    expect((await call(`${base}/files`, { token: owner.token })).data).toHaveLength(2);
    const stale = { path: 'index.js', content: 'stale', baseVersion: 0 };
    expect((await call(`${base}/files`, { token: owner.token, method: 'PUT', body: stale })).status).toBe(409);
    expect((await call(`${base}/messages`, { token: owner.token })).data.map((m: { seq: number }) => m.seq)).toEqual([1, 2]);

    const greeting = next(socket, 'message:new');
    await emit(socket, 'message:send', { projectId: project.id, clientId: 'm-bare', text: '@AI' });
    expect((await greeting).kind).toBe('ai');

    const ended = next(socket, 'ai:end');
    await emit(socket, 'message:send', { projectId: project.id, clientId: 'm2', text: '@ai __fail__' });
    expect((await ended).error).toBeTruthy();
    socket.close();
});

it('drops unsafe AI file paths', () => {
    const parsed = parseReply('Hi\n<<<FILE ../evil.js>>>\nx\n<<<END>>>\n<<<FILE src/ok.js>>>\ny\n<<<END>>>\n');
    expect(parsed.files.map(f => f.path)).toEqual(['src/ok.js']);
    expect(parsed.text).toBe('Hi');
});

it('lets only members into a call and passes signals only between its participants', async () => {
    const people = await Promise.all(['call-a', 'call-b', 'call-c'].map(name => register(`${name}@example.com`)));
    const [a, b, outsider] = await Promise.all(people.map(p => connect(p.token)));
    const { id: projectId } = (await call('/projects', { token: people[0]!.token, body: { name: 'Call' } })).data;
    const state = { mic: true, cam: true, screen: false };
    await call(`/projects/${projectId}/members`, { token: people[0]!.token, method: 'PUT', body: { email: 'call-b@example.com', role: 'viewer' } });

    expect(await emit(outsider!, 'call:join', { projectId, state })).toMatchObject({ ok: false });
    await emit(b!, 'project:join', { projectId });
    const announced = next(b!, 'call:peers');
    expect((await emit(a!, 'call:join', { projectId, state })).data.peers).toHaveLength(1);
    expect((await announced).peers[0]).toMatchObject({ id: a!.id, name: 'call-a', cam: true });

    // B is a member but has not joined yet, so nothing it sends may reach A.
    const signals: unknown[] = [];
    a!.on('call:signal', s => signals.push(s));
    const signal = (sdp: string) => ({ projectId, to: a!.id, data: { description: { type: 'offer', sdp } } });
    b!.emit('call:signal', signal('early'));
    outsider!.emit('call:signal', signal('outsider'));
    expect((await emit(b!, 'call:join', { projectId, state })).data.peers).toHaveLength(2);
    const received = next(a!, 'call:signal');
    b!.emit('call:signal', { projectId, to: a!.id, data: 'bad' });
    b!.emit('call:signal', signal('real'));
    await received;
    expect(signals).toEqual([{ from: b!.id, data: { description: { type: 'offer', sdp: 'real' } } }]);

    // Removing a member ends their part in the call.
    const left = next(a!, 'call:peers');
    const { members } = (await call(`/projects/${projectId}`, { token: people[0]!.token })).data;
    const { id: memberId } = members.find((m: { name: string }) => m.name === 'call-b');
    await call(`/projects/${projectId}/members/${memberId}`, { token: people[0]!.token, method: 'DELETE' });
    expect((await left).peers.map((p: { id: string }) => p.id)).toEqual([a!.id]);
    for (const socket of [a, b, outsider]) socket!.close();
});

it('signs in with Google only after a matching state and a verified email, and never takes over an existing account', async () => {
    const realFetch = globalThis.fetch;
    let profile: Record<string, unknown> = {};
    const exchanges: URLSearchParams[] = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const target = String(input);
        if (target === 'https://oauth2.googleapis.com/token') {
            exchanges.push(new URLSearchParams(String(init!.body)));
            return Response.json({ access_token: 'google-token' });
        }
        if (target.startsWith('https://openidconnect.googleapis.com/')) return Response.json(profile);
        return realFetch(input, init);
    });
    const visit = (path: string, cookie = '') => realFetch(`${url}/api/auth${path}`, { redirect: 'manual', headers: { cookie } });
    async function signIn(person: Record<string, unknown>, tamper = false) {
        profile = person;
        const start = await visit('/oauth/google');
        const target = new URL(start.headers.get('location')!);
        const cookie = start.headers.getSetCookie()[0]!.split(';')[0]!;
        const state = tamper ? 'forged' : target.searchParams.get('state');
        const done = await visit(`/oauth/google/callback?code=abc&state=${state}`, cookie);
        return { target, location: done.headers.get('location')!, refresh: done.headers.getSetCookie().find(c => c.startsWith('dc_refresh'))?.split(';')[0] };
    }
    try {
        expect((await call('/auth/providers')).data).toEqual([{ id: 'google', label: 'Google' }]);
        expect((await visit('/oauth/github')).status).toBe(404);

        const person = { sub: 'g-1', email: 'Person@Example.com', email_verified: true, name: 'Person' };
        const first = await signIn(person);
        expect(first.target.origin + first.target.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
        expect(first.target.searchParams.get('redirect_uri')).toBe('http://app.test/api/auth/oauth/google/callback');
        expect(first.target.searchParams.get('code_challenge_method')).toBe('S256');
        expect(first.location).toBe('/projects');
        expect(exchanges[0]!.get('code_verifier')).toBeTruthy();
        const session = await call('/auth/refresh', { method: 'POST', cookie: first.refresh });
        expect(session.data.user).toMatchObject({ email: 'person@example.com', name: 'Person' });
        expect(session.data.user).not.toHaveProperty('google');
        expect((await signIn(person)).location).toBe('/projects');
        expect((await call('/auth/refresh', { method: 'POST', cookie: (await signIn(person)).refresh })).data.user.id).toBe(session.data.user.id);

        // No password was ever set, so none can be used.
        expect((await call('/auth/login', { body: { email: 'person@example.com', password: '' } })).status).toBe(400);
        expect((await call('/auth/login', { body: { email: 'person@example.com', password: 'anything' } })).status).toBe(401);

        const forged = await signIn(person, true);
        expect(forged.location).toMatch(/^\/login\?error=/);
        expect(forged.refresh).toBeUndefined();
        expect((await signIn({ ...person, sub: 'g-2', email: 'new@example.com', email_verified: false })).location).toMatch(/verified|failed/i);

        await register('victim@example.com');
        const takeover = await signIn({ sub: 'g-3', email: 'victim@example.com', email_verified: true, name: 'X' });
        expect(decodeURIComponent(takeover.location)).toContain('Sign in with your password');
        expect(takeover.refresh).toBeUndefined();
    } finally {
        spy.mockRestore();
    }
});
