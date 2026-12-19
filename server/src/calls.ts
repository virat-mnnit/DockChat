import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import type { CallPeer, CallState } from '../../shared/contract.ts';
import { AppError, conflict } from './errors.ts';

/** Every browser sends its video to every other one, so larger calls would overload them. */
export const MAX_CALL = 6;

const text = (max: number) => z.string().max(max);
export const callState = z.object({ mic: z.boolean(), cam: z.boolean(), screen: z.boolean() });
export const callSignal = z.union([
    z.object({ description: z.object({ type: z.enum(['offer', 'answer']), sdp: text(50_000) }) }),
    z.object({ candidate: z.object({ candidate: text(2000), sdpMid: text(50).nullish(), sdpMLineIndex: z.number().int().min(0).nullish(), usernameFragment: text(300).nullish() }) }),
]);

/** Tracks who is in each project's call and passes connection details between them. Media never reaches the server. */
export function createCalls(io: Server, room: (projectId: string) => string) {
    const calls = new Map<string, Map<string, CallPeer>>(); // project id -> socket id -> person

    const peers = (projectId: string) => [...(calls.get(projectId)?.values() ?? [])];
    const announce = (projectId: string) => void io.to(room(projectId)).emit('call:peers', { peers: peers(projectId) });

    function leave(projectId: string, socketId: string) {
        const call = calls.get(projectId);
        if (!call?.delete(socketId)) return;
        if (!call.size) calls.delete(projectId);
        announce(projectId);
    }

    return {
        peers,
        leave,
        join(projectId: string, socket: Socket, person: { userId: string; name: string }, state: CallState) {
            // The socket can drop, or the member can be removed, while access is being checked.
            if (!socket.connected || !socket.rooms.has(room(projectId))) throw new AppError(409, 'Not connected to this project');
            const call = calls.get(projectId) ?? new Map<string, CallPeer>();
            if (!call.has(socket.id) && call.size >= MAX_CALL) throw conflict(`This call is full (${MAX_CALL} people)`);
            call.set(socket.id, { id: socket.id, ...person, ...state });
            calls.set(projectId, call);
            announce(projectId);
            return peers(projectId);
        },
        setState(projectId: string, socketId: string, state: CallState) {
            const peer = calls.get(projectId)?.get(socketId);
            if (!peer) return;
            Object.assign(peer, state);
            announce(projectId);
        },
        /** Only people in the same call can reach each other. */
        signal(projectId: string, from: string, to: string, data: z.infer<typeof callSignal>) {
            const call = calls.get(projectId);
            if (call?.has(from) && call.has(to)) io.to(to).emit('call:signal', { from, data });
        },
        removeUser(projectId: string, userId: string) {
            for (const peer of peers(projectId)) if (peer.userId === userId) leave(projectId, peer.id);
        },
        disconnected(socketId: string) {
            for (const projectId of [...calls.keys()]) leave(projectId, socketId);
        },
    };
}
