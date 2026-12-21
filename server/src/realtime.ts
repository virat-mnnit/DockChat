import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { Ack } from '../../shared/contract.ts';
import { runAgent } from './agent.ts';
import { isBusy, type AiProvider } from './ai.ts';
import { identify } from './auth.ts';
import { callSignal, callState, createCalls } from './calls.ts';
import { createIce } from './ice.ts';
import { AppError } from './errors.ts';
import type { Limiter } from './limiter.ts';
import { authorize, type Notify } from './projects.ts';
import type { Store } from './store/types.ts';

const AI_TIMEOUT_MS = 600_000; // a planned build makes several model calls
const TIMED_OUT = 'timeout';
const stopReason = (signal: AbortSignal) => (signal.reason === TIMED_OUT ? 'The AI took too long. Try a smaller request.' : 'Stopped');
const room = (projectId: string) => `project:${projectId}`;

export function createRealtime(store: Store, limiter: Limiter, ai: AiProvider) {
    const io = new Server({ maxHttpBufferSize: 64_000, serveClient: false });
    const calls = createCalls(io, room);
    const ice = createIce();
    const runs = new Map<string, AbortController>(); // one AI run per project

    io.use(async (socket, next) => {
        try {
            socket.data.auth = await identify(store, socket.handshake.auth?.token);
            next();
        } catch {
            next(new Error('unauthorized'));
        }
    });

    /** Wraps an event handler with session check, validation and error replies, so no input can crash the server. */
    function on<S extends z.ZodType>(socket: Socket, event: string, schema: S, handler: (input: z.infer<S>, userId: string) => Promise<unknown>) {
        socket.on(event, async (payload: unknown, ack: unknown) => {
            const reply: Ack<unknown> = typeof ack === 'function' ? (ack as Ack<unknown>) : () => {};
            try {
                const { userId, sessionId } = socket.data.auth;
                if (!(await store.session(sessionId))) {
                    socket.disconnect(true);
                    return;
                }
                reply({ ok: true, data: await handler(schema.parse(payload), userId) });
            } catch (error) {
                const invalid = error instanceof z.ZodError;
                if (!invalid && !(error instanceof AppError)) console.error(`${event}:`, error);
                reply({ ok: false, error: error instanceof AppError ? error.message : invalid ? 'Invalid request' : 'Something went wrong' });
            }
        });
    }

    async function runAi(projectId: string, request: string, from: string, triggerId: string, abort: AbortController) {
        const timeout = setTimeout(() => abort.abort(TIMED_OUT), AI_TIMEOUT_MS);
        const runId = randomUUID();
        io.to(room(projectId)).emit('ai:start', { runId });
        let failure: string | undefined;
        try {
            const [history, files, project] = await Promise.all([store.messages(projectId, { limit: 100 }), store.files(projectId), store.project(projectId)]);
            // Only names and roles go to the model, never email addresses.
            const users = await store.usersByIds(project!.members.map(m => m.userId));
            const members = users.map(u => ({ name: u.name, role: project!.members.find(m => m.userId === u.id)!.role }));
            const result = await runAgent({
                ai, request, from, members, files, signal: abort.signal,
                history: history.filter(m => m.id !== triggerId),
                onSteps: steps => io.to(room(projectId)).emit('ai:progress', { runId, steps }),
                onText: text => io.to(room(projectId)).emit('ai:chunk', { runId, text }),
            });
            const { message } = await store.addMessage(projectId, {
                kind: 'ai', senderId: 'ai', senderName: 'DockChat AI', clientId: runId, text: result.text,
                ...(result.files.length > 0 && { proposal: { status: 'pending' as const, files: result.files } }),
            });
            io.to(room(projectId)).emit('message:new', message);
        } catch (error) {
            console.error('AI run failed:', (error as Error).message);
            failure = abort.signal.aborted ? stopReason(abort.signal) : isBusy(error) ? 'Gemini is busy right now. Try again in a minute.' : 'The AI request failed. Please try again.';
        } finally {
            clearTimeout(timeout);
            runs.delete(projectId);
            io.to(room(projectId)).emit('ai:end', { runId, error: failure });
        }
    }

    const id = z.string().min(1).max(64);

    /**
     * For events from someone already admitted to a call. Nothing is awaited, so connection details
     * arrive in the order they were sent.
     */
    function onCall<S extends z.ZodType>(socket: Socket, event: string, schema: S, handler: (input: z.infer<S>) => void) {
        socket.on(event, (payload: unknown) => {
            const input = schema.safeParse(payload);
            if (input.success) handler(input.data);
        });
    }

    io.on('connection', socket => {
        on(socket, 'call:join', z.object({ projectId: id, state: callState }), async ({ projectId, state }, userId) => {
            await limiter.consume(`call:${userId}`, 20, 60);
            const [user] = await store.usersByIds([userId]);
            await authorize(store, projectId, userId);
            await socket.join(room(projectId));
            const servers = await ice.servers();
            return { peers: calls.join(projectId, socket, { userId, name: user!.name }, state), iceServers: servers };
        });
        onCall(socket, 'call:signal', z.object({ projectId: id, to: id, data: callSignal }), ({ projectId, to, data }) => calls.signal(projectId, socket.id, to, data));
        onCall(socket, 'call:state', z.object({ projectId: id, state: callState }), ({ projectId, state }) => calls.setState(projectId, socket.id, state));
        onCall(socket, 'call:leave', z.object({ projectId: id }), ({ projectId }) => calls.leave(projectId, socket.id));
        socket.on('disconnect', () => calls.disconnected(socket.id));

        on(socket, 'project:join', z.object({ projectId: id, after: z.number().int().min(0).optional() }), async ({ projectId, after }, userId) => {
            await authorize(store, projectId, userId);
            await socket.join(room(projectId));
            socket.emit('call:peers', { peers: calls.peers(projectId) });
            return { messages: await store.messages(projectId, { after, limit: after === undefined ? 50 : 500 }), aiRunning: runs.has(projectId) };
        });

        on(socket, 'message:send', z.object({ projectId: id, clientId: id, text: z.string().trim().min(1).max(4000) }), async ({ projectId, clientId, text }, userId) => {
            await limiter.consume(`msg:${userId}`, 60, 60);
            await authorize(store, projectId, userId, 'editor');
            const [user] = await store.usersByIds([userId]);
            const { message, duplicate } = await store.addMessage(projectId, { kind: 'user', senderId: userId, senderName: user!.name, clientId, text });
            if (duplicate) return { message };
            socket.to(room(projectId)).emit('message:new', message);

            let notice: string | undefined;
            const mention = /(^|\s)@ai\b/i;
            if (mention.test(text)) {
                // A bare "@ai" still gets an answer.
                const prompt = text.replace(/@ai\b/gi, '').trim() || 'Greet the team briefly and say how you can help.';
                try {
                    await limiter.consume(`ai:${userId}`, 10, 60);
                    if (runs.has(projectId)) notice = 'The AI is already working in this project.';
                    else {
                        // Claimed synchronously so two requests cannot both start a run.
                        const abort = new AbortController();
                        runs.set(projectId, abort);
                        void runAi(projectId, prompt, user!.name, message.id, abort);
                    }
                } catch (error) {
                    notice = (error as Error).message;
                }
            }
            return { message, notice };
        });

        on(socket, 'ai:cancel', z.object({ projectId: id }), async ({ projectId }, userId) => {
            await authorize(store, projectId, userId, 'editor');
            runs.get(projectId)?.abort();
        });
    });

    const notify: Notify = {
        filesChanged: projectId => void io.to(room(projectId)).emit('files:changed'),
        async messageChanged(projectId, messageId) {
            io.to(room(projectId)).emit('message:update', await store.message(projectId, messageId));
        },
        membersChanged(projectId, removedUserId) {
            io.to(room(projectId)).emit('members:changed');
            if (!removedUserId) return;
            calls.removeUser(projectId, removedUserId);
            // Removed members must stop receiving room events immediately.
            for (const socket of io.sockets.sockets.values()) {
                if (socket.data.auth.userId === removedUserId) void socket.leave(room(projectId));
            }
        },
    };

    return {
        notify,
        attach: (server: HttpServer) => io.attach(server),
        async close() {
            for (const run of runs.values()) run.abort();
            await io.close();
        },
    };
}
