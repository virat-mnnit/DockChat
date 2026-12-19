import { afterAll, beforeAll, expect, it } from 'vitest';
import { api, createProject, join, nextMessage, register, startServer, type Server } from './harness.ts';

let server: Server;
beforeAll(async () => { server = await startServer(); });
afterAll(() => server.stop());

it('runs the main flow with no external services', async () => {
    const alice = await register(server, 'alice@example.com');
    const bob = await register(server, 'bob@example.com');

    const login = await api(server, '/users/login', { method: 'POST', body: { email: 'alice@example.com', password: 'local-test-password' } });
    expect(login.status).toBe(200);
    expect(login.data.user.password).toBeUndefined();

    const project = await createProject(server, alice.token, 'smoke');
    await api(server, '/projects/add-user', { token: alice.token, method: 'PUT', body: { projectId: project._id, users: [bob.user._id] } });
    const list = await api(server, '/projects/all', { token: bob.token });
    expect(list.data.projects).toHaveLength(1);

    const a = await join(server, alice.token, project._id);
    const b = await join(server, bob.token, project._id);
    const received = nextMessage(b);
    a.emit('project-message', { message: 'hello', sender: alice.user });
    expect((await received).message).toBe('hello');

    const reply = nextMessage(a);
    a.emit('project-message', { message: '@ai make an express server', sender: alice.user });
    expect(Object.keys(JSON.parse((await reply).message).fileTree)).toEqual(['app.js', 'package.json']);

    await api(server, '/users/logout', { token: bob.token });
    expect((await api(server, '/users/profile', { token: bob.token })).status).toBe(401);
    a.close(); b.close();
});
