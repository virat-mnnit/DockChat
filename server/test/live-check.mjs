// Manual end-to-end check against running dev servers (npm run dev), through the Vite proxy.
// Creates throwaway accounts and a project, then deletes the project.
import { io } from 'socket.io-client';

const base = 'http://localhost:5173';
let cookie = '';
let token = '';
async function call(path, method = 'GET', body) {
    const res = await fetch(`${base}/api${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'x-dockchat': '1', cookie, ...(token && { authorization: `Bearer ${token}` }) },
        body: body && JSON.stringify(body),
    });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const data = res.status === 204 ? null : await res.json();
    console.log(method, path.replace(/[0-9a-f-]{36}/g, ':id'), res.status);
    return data;
}

const email = `check-${Date.now()}@example.com`;
token = (await call('/auth/register', 'POST', { email, name: 'Check', password: 'password-123' })).accessToken;
token = (await call('/auth/refresh', 'POST')).accessToken;
const project = await call('/projects', 'POST', { name: 'live check' });

const socket = io(base, { auth: { token }, transports: ['websocket'] });
await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
await socket.emitWithAck('project:join', { projectId: project.id });
let chunks = 0;
socket.on('ai:chunk', () => chunks++);
const reply = new Promise(resolve => socket.on('message:new', m => m.kind === 'ai' && resolve(m)));
await socket.emitWithAck('message:send', { projectId: project.id, clientId: crypto.randomUUID(), text: '@ai make an express server' });
const ai = await reply;
console.log('AI chunks:', chunks, '| proposed:', ai.proposal.files.map(f => f.path).join(', '));
await call(`/projects/${project.id}/proposals/${ai.id}/accept`, 'POST');
console.log('files saved:', (await call(`/projects/${project.id}/files`)).map(f => `${f.path} v${f.version}`).join(', '));
await call(`/projects/${project.id}`, 'DELETE');
socket.close();
