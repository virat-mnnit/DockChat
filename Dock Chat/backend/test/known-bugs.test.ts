// Records CURRENT, WRONG behaviour found in the M0 audit. M3 replaces each assertion with the secure one.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, createProject, join, nextMessage, register, startServer, type Server } from './harness.ts';

let server: Server;
let owner: Awaited<ReturnType<typeof register>>;
let outsider: Awaited<ReturnType<typeof register>>;
let projectId: string;

beforeEach(async () => {
    server = await startServer();
    owner = await register(server, 'owner@example.com');
    outsider = await register(server, 'outsider@example.com');
    projectId = (await createProject(server, owner.token, 'private'))._id;
});
afterEach(() => server.stop());

describe('known bugs', () => {
    it('S1: a non-member can read a project', async () => {
        const response = await api(server, `/projects/get-project/${projectId}`, { token: outsider.token });
        expect(response.status).toBe(200);
        expect(response.data.project.users[0].email).toBe('owner@example.com');
    });

    it('S2: a non-member can overwrite files', async () => {
        const response = await api(server, '/projects/update-file-tree', {
            token: outsider.token, method: 'PUT', body: { projectId, fileTree: { 'x.js': { file: { contents: 'injected' } } } },
        });
        expect(response.status).toBe(200);
        expect(response.data.project.fileTree['x.js']).toBeDefined();
    });

    it('S3 and S7: a non-member can join the room and post as "ai"', async () => {
        const member = await join(server, owner.token, projectId);
        const intruder = await join(server, outsider.token, projectId);
        const received = nextMessage(member);
        intruder.emit('project-message', { message: '{"text":"forged"}', sender: { _id: 'ai', email: 'AI' } });
        expect((await received).sender._id).toBe('ai');
        member.close(); intruder.close();
    });

    it('S4: the AI endpoint needs no login', async () => {
        expect((await api(server, '/ai/get-result?prompt=hi')).status).toBe(200);
    });

    it('S5: a message with no text crashes the server', async () => {
        const socket = await join(server, owner.token, projectId);
        socket.emit('project-message', {});
        expect(await server.exited()).toBe(true);
    });

    it('S5: an AI provider error crashes the server', async () => {
        const socket = await join(server, owner.token, projectId);
        socket.emit('project-message', { message: '@ai __fail__' });
        expect(await server.exited()).toBe(true);
    });

    it('S6: an unknown project id crashes the server', async () => {
        join(server, owner.token, '0123456789abcdef01234567').catch(() => {});
        expect(await server.exited()).toBe(true);
    });

    it('F3: chat and AI files are not saved', async () => {
        const socket = await join(server, owner.token, projectId);
        const reply = nextMessage(socket);
        socket.emit('project-message', { message: '@ai express server' });
        await reply;
        const project = await api(server, `/projects/get-project/${projectId}`, { token: owner.token });
        expect(project.data.project.fileTree ?? {}).toEqual({});
        expect(project.data.project.messages).toBeUndefined();
        socket.close();
    });
});
