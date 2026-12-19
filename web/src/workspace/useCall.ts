import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { CallPeer, CallSignal } from '../../../shared/contract.ts';
import { useToast } from '../components/ui.tsx';
import { Mesh, type Remote } from '../lib/mesh.ts';

interface Local { mic: boolean; audio: MediaStreamTrack | null; camera: MediaStreamTrack | null; screen: MediaStreamTrack | null }
type JoinReply = { ok: true; data: { peers: CallPeer[]; iceServers: RTCIceServer[] } } | { ok: false; error: string };

const nothing: Local = { mic: false, audio: null, camera: null, screen: null };
const describe = ({ mic, camera, screen }: Local) => ({ mic, cam: !!camera, screen: !!screen });

async function capture(kind: 'audio' | 'video') {
    const stream = await navigator.mediaDevices.getUserMedia(kind === 'audio'
        ? { audio: { echoCancellation: true, noiseSuppression: true } }
        : { video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } } });
    return stream.getTracks()[0]!;
}

/** The project's video call: who is in it, this person's devices and the connections to everyone else. */
export function useCall(projectId: string, socket: Socket | null) {
    const [peers, setPeers] = useState<CallPeer[]>([]);
    const [status, setStatus] = useState<'idle' | 'joining' | 'joined'>('idle');
    const [remotes, setRemotes] = useState<Record<string, Remote>>({});
    const [local, setLocal] = useState<Local>(nothing);
    const localRef = useRef<Local>(nothing);
    const mesh = useRef<Mesh | null>(null);
    const attempt = useRef(0); // 0 while not in a call; changes so late device prompts are ignored
    const attempts = useRef(0);
    const toast = useToast();

    const update = useCallback((patch: Partial<Local>) => {
        const next = localRef.current = { ...localRef.current, ...patch };
        setLocal(next);
        void mesh.current?.setTrack('audio', next.audio);
        void mesh.current?.setTrack('video', next.screen ?? next.camera);
        if (mesh.current) socket?.emit('call:state', { projectId, state: describe(next) });
    }, [projectId, socket]);

    const leave = useCallback(() => {
        if (!attempt.current) return;
        attempt.current = 0;
        mesh.current?.close();
        mesh.current = null;
        const { audio, camera, screen } = localRef.current;
        for (const track of [audio, camera, screen]) track?.stop(); // turns the camera light off
        localRef.current = nothing;
        setLocal(nothing);
        setRemotes({});
        setStatus('idle');
        if (socket?.connected) socket.emit('call:leave', { projectId });
    }, [projectId, socket]);

    /** Enters the call on the server and connects to everyone in it. Runs again after a lost connection. */
    const enter = useCallback(async () => {
        const current = attempt.current;
        const id = socket!.id;
        const reply: JoinReply = await socket!.timeout(10_000).emitWithAck('call:join', { projectId, state: describe(localRef.current) })
            .catch(() => ({ ok: false, error: 'Could not join the call' }));
        if (current !== attempt.current) {
            // Left while joining. A newer attempt joins for itself.
            if (reply.ok && !attempt.current) socket!.emit('call:leave', { projectId });
            return;
        }
        if (socket!.id !== id) return; // the connection dropped meanwhile; reconnecting enters again
        if (!reply.ok) {
            toast(reply.error);
            return leave();
        }
        mesh.current?.close();
        const next: Mesh = mesh.current = new Mesh(reply.data.iceServers, (to: string, data: CallSignal) => socket!.emit('call:signal', { projectId, to, data }),
            remotes => { if (mesh.current === next) setRemotes(remotes); });
        update({}); // hands the current tracks to the new connections
        setStatus('joined');
        for (const peer of reply.data.peers) if (peer.id !== id) void next.connect(peer.id);
    }, [projectId, socket, toast, leave, update]);

    useEffect(() => {
        if (!socket) return;
        let known = 0;
        const onPeers = ({ peers }: { peers: CallPeer[] }) => {
            if (!known && peers.length && !attempt.current) toast(`${peers[0]!.name} is in a call. Press Join call to take part.`, 'info');
            known = peers.length;
            setPeers(peers);
            mesh.current?.keepOnly(peers.map(p => p.id));
        };
        const onSignal = ({ from, data }: { from: string; data: CallSignal }) => void mesh.current?.receive(from, data);
        const onConnect = () => { if (attempt.current) void enter(); };
        socket.on('call:peers', onPeers);
        socket.on('call:signal', onSignal);
        socket.on('connect', onConnect);
        return () => {
            leave();
            socket.off('call:peers', onPeers);
            socket.off('call:signal', onSignal);
            socket.off('connect', onConnect);
        };
    }, [socket, enter, leave, toast]);

    /** Asks for a device, unless the person leaves the call before answering the browser's prompt. */
    const request = async (open: () => Promise<MediaStreamTrack>) => {
        const current = attempt.current;
        const track = await open();
        if (current === attempt.current) return track;
        track.stop();
        return null;
    };

    const openDevice = async (kind: 'audio' | 'video') => {
        const current = attempt.current;
        try {
            const track = await request(() => capture(kind));
            if (!track) return;
            // A second click while the browser was asking must not open the device twice.
            if (localRef.current[kind === 'audio' ? 'audio' : 'camera']) return track.stop();
            // Fires when a device is unplugged or its permission is withdrawn.
            track.onended = () => update(kind === 'audio' ? { audio: null, mic: false } : { camera: null });
            update(kind === 'audio' ? { audio: track, mic: true } : { camera: track });
        } catch (error) {
            if (current !== attempt.current) return;
            const device = kind === 'audio' ? 'microphone' : 'camera';
            const name = (error as Error).name;
            toast(name === 'NotAllowedError' ? `The ${device} is blocked. Allow it in the browser's address bar.`
                : name === 'NotFoundError' ? `No ${device} was found.`
                    : `The ${device} could not start. Another app or browser may be using it.`);
        }
    };

    const join = async () => {
        if (attempt.current || !socket?.connected) return;
        if (!navigator.mediaDevices) return toast('Video calls need HTTPS or localhost.');
        const current = attempt.current = ++attempts.current;
        setStatus('joining');
        // Asked for separately, so a missing camera still leaves the microphone working.
        await openDevice('audio');
        if (current === attempt.current) await openDevice('video');
        if (current === attempt.current) await enter();
    };

    const toggleMic = () => {
        const { audio, mic } = localRef.current;
        if (!audio) return void openDevice('audio');
        audio.enabled = !mic;
        update({ mic: !mic });
    };

    const toggleCamera = () => {
        const { camera } = localRef.current;
        if (!camera) return void openDevice('video');
        update({ camera: null });
        camera.stop();
    };

    const toggleScreen = async () => {
        const { screen } = localRef.current;
        if (screen) {
            update({ screen: null });
            return screen.stop();
        }
        try {
            const track = await request(async () => (await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } } })).getVideoTracks()[0]!);
            if (!track) return;
            track.onended = () => update({ screen: null }); // the browser's own "Stop sharing" button
            update({ screen: track });
        } catch (error) {
            if ((error as Error).name !== 'NotAllowedError') toast('Screen sharing could not start.');
        }
    };

    return { peers, status, remotes, local, me: socket?.id, join, leave, toggleMic, toggleCamera, toggleScreen };
}

export type CallControls = ReturnType<typeof useCall>;
