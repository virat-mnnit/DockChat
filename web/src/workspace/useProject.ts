import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { io, type Socket } from 'socket.io-client';
import type { AiStep, Message, ProjectDetail, ProjectFile } from '../../../shared/contract.ts';
import { useToast } from '../components/ui.tsx';
import { api, getToken, refresh } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';

export interface Pending { clientId: string; text: string; failed: boolean }
type Reply<T> = { ok: true; data: T } | { ok: false; error: string };

const merge = (current: Message[], incoming: Message[]) =>
    [...new Map([...current, ...incoming].map(m => [m.id, m])).values()].sort((a, b) => a.seq - b.seq);

/** All server state for one project: REST for loading, a socket for live updates. */
export function useProject(projectId: string) {
    const [project, setProject] = useState<ProjectDetail | null>(null);
    const [files, setFiles] = useState<ProjectFile[]>([]);
    const [messages, setMessages] = useState<Message[]>([]);
    const [pending, setPending] = useState<Pending[]>([]);
    const [aiText, setAiText] = useState<string | null>(null);
    const [aiSteps, setAiSteps] = useState<AiStep[]>([]);
    const [connected, setConnected] = useState(false);
    const [hasOlder, setHasOlder] = useState(false);
    const [socket, setSocket] = useState<Socket | null>(null);
    const socketRef = useRef<Socket | null>(null);
    const lastSeq = useRef(0);
    const navigate = useNavigate();
    const toast = useToast();
    const { user } = useAuth();

    const receive = useCallback((incoming: Message[]) => {
        for (const m of incoming) lastSeq.current = Math.max(lastSeq.current, m.seq);
        setMessages(current => merge(current, incoming));
        setPending(list => list.filter(p => !incoming.some(m => m.clientId === p.clientId && m.senderId === user?.id)));
    }, [user?.id]);

    const loadFiles = useCallback(() => api<ProjectFile[]>(`/projects/${projectId}/files`).then(setFiles).catch(() => {}), [projectId]);
    const loadProject = useCallback(() => api<ProjectDetail>(`/projects/${projectId}`).then(setProject).catch(error => {
        toast(error.status === 404 ? 'You no longer have access to this project' : error.message);
        navigate('/projects');
    }), [projectId, navigate, toast]);

    useEffect(() => {
        void loadProject();
        void loadFiles();

        const socket = io({ auth: cb => cb({ token: getToken() }) });
        socketRef.current = socket;
        setSocket(socket);

        const reconnectWithFreshToken = () => void refresh().then(result => { if (result && socketRef.current === socket) socket.connect(); });

        socket.on('connect', () => {
            const after = lastSeq.current || undefined;
            // Ask for everything since the last message seen, so a dropped connection loses nothing.
            socket.emit('project:join', { projectId, after }, (reply: Reply<{ messages: Message[]; aiRunning: boolean }>) => {
                if (!reply.ok) return toast(reply.error);
                setConnected(true);
                if (after === undefined) setHasOlder(reply.data.messages.length === 50);
                receive(reply.data.messages);
                setAiText(current => (reply.data.aiRunning ? current ?? '' : null));
            });
            if (after !== undefined) void loadFiles();
        });
        socket.on('disconnect', reason => {
            setConnected(false);
            if (reason === 'io server disconnect') reconnectWithFreshToken();
        });
        socket.on('connect_error', error => { if (error.message === 'unauthorized') reconnectWithFreshToken(); });
        socket.on('message:new', (m: Message) => receive([m]));
        socket.on('message:update', (m: Message) => receive([m]));
        socket.on('files:changed', loadFiles);
        socket.on('members:changed', loadProject);
        socket.on('ai:start', () => { setAiText(''); setAiSteps([]); });
        socket.on('ai:progress', ({ steps }: { steps: AiStep[] }) => { setAiSteps(steps); setAiText(''); });
        socket.on('ai:chunk', ({ text }: { text: string }) => setAiText(current => (current ?? '') + text));
        socket.on('ai:end', ({ error }: { error?: string }) => {
            setAiText(null);
            if (error) toast(error, error === 'Stopped' ? 'info' : 'error');
        });

        return () => {
            socketRef.current = null;
            setSocket(null);
            socket.disconnect();
        };
    }, [projectId, loadProject, loadFiles, receive, toast]);

    const send = useCallback((text: string, clientId: string = crypto.randomUUID()) => {
        setPending(list => [...list.filter(p => p.clientId !== clientId), { clientId, text, failed: false }]);
        const fail = (message: string) => {
            setPending(list => list.map(p => (p.clientId === clientId ? { ...p, failed: true } : p)));
            toast(message);
        };
        // Retrying with the same clientId cannot create a duplicate.
        socketRef.current?.timeout(8000).emit('message:send', { projectId, clientId, text },
            (timeout: Error | null, reply: Reply<{ message: Message; notice?: string }>) => {
                if (timeout) return fail('Message not sent. Check your connection.');
                if (!reply.ok) return fail(reply.error);
                receive([reply.data.message]);
                if (reply.data.notice) toast(reply.data.notice, 'info');
            });
    }, [projectId, receive, toast]);

    const loadOlder = async () => {
        const older = await api<Message[]>(`/projects/${projectId}/messages?before=${messages[0]?.seq}`);
        setHasOlder(older.length === 50);
        setMessages(current => merge(older, current));
    };

    return {
        socket, project, files, setFiles, messages, pending, aiText, aiSteps, connected, hasOlder, send, loadOlder, loadFiles, loadProject,
        cancelAi: () => socketRef.current?.emit('ai:cancel', { projectId }),
        canEdit: !!project && project.role !== 'viewer',
    };
}

export type ProjectState = ReturnType<typeof useProject>;
