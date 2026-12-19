import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { io, type Socket } from 'socket.io-client';

const cwd = fileURLToPath(new URL('..', import.meta.url));

export interface Server {
    url: string;
    output: () => string;
    exited: (ms?: number) => Promise<boolean>;
    stop: () => void;
}

export async function startServer(): Promise<Server> {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'dev/start-mock.ts'], {
        cwd, env: { ...process.env, PORT: String(port) },
    });
    let log = '';
    const exit = new Promise<void>(resolve => child.once('exit', () => resolve()));
    await new Promise<void>((resolve, reject) => {
        const read = (chunk: Buffer) => {
            log += chunk;
            if (log.includes('Server is running')) resolve();
        };
        child.stdout!.on('data', read);
        child.stderr!.on('data', read);
        child.once('exit', () => reject(new Error(`server exited during startup:\n${log}`)));
    });
    return {
        url: `http://127.0.0.1:${port}`,
        output: () => log,
        exited: (ms = 3000) => Promise.race([exit.then(() => true), new Promise<boolean>(r => setTimeout(r, ms, false))]),
        stop: () => { child.kill(); },
    };
}

export async function api(server: Server, path: string, options: { token?: string; method?: string; body?: unknown } = {}) {
    const response = await fetch(server.url + path, {
        method: options.method ?? 'GET',
        headers: {
            'Content-Type': 'application/json',
            ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* plain text reply */ }
    return { status: response.status, data };
}

export async function register(server: Server, email: string) {
    const { data } = await api(server, '/users/register', { method: 'POST', body: { email, password: 'local-test-password' } });
    return { token: data.token as string, user: data.user };
}

export async function createProject(server: Server, token: string, name: string) {
    return (await api(server, '/projects/create', { token, method: 'POST', body: { name } })).data;
}

export function join(server: Server, token: string, projectId: string): Promise<Socket> {
    const socket = io(server.url, { auth: { token }, query: { projectId }, reconnection: false, transports: ['websocket'] });
    return new Promise((resolve, reject) => {
        socket.once('connect', () => resolve(socket));
        socket.once('connect_error', reject);
    });
}

export const nextMessage = (socket: Socket) =>
    new Promise<any>(resolve => socket.once('project-message', resolve));
