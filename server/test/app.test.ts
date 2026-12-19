import { afterAll, beforeAll, expect, it } from 'vitest';
import { io, type Socket } from 'socket.io-client';

process.env.DATA_FILE = '';
process.env.NODE_ENV = 'test';
for (const key of ['MONGODB_URI', 'REDIS_URL', 'GEMINI_API_KEY']) delete process.env[key];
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
