import { Maximize2, Mic, MicOff, Minimize2, MonitorUp, PhoneOff, Video, VideoOff } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '../components/ui.tsx';
import type { CallControls } from './useCall.ts';

export function CallButton({ call, connected }: { call: CallControls; connected: boolean }) {
    if (call.status !== 'idle') return null;
    const count = call.peers.length;
    return (
        <Button variant={count ? 'ok' : 'ghost'} disabled={!connected} onClick={call.join}>
            <Video size={15} /> {count ? `Join call · ${count}` : 'Call'}
        </Button>
    );
}

interface TileProps { name: string; stream: MediaStream | null; video: boolean; mic: boolean; screen: boolean; self?: boolean; note?: string; expanded: boolean }

function Tile({ name, stream, video, mic, screen, self, note, expanded }: TileProps) {
    const ref = useRef<HTMLVideoElement>(null);
    useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream]);
    return (
        <li className={`relative overflow-hidden rounded-xl border border-line bg-raised ${expanded ? `min-h-0 ${screen ? 'col-span-full row-span-2' : ''}` : 'aspect-video h-full shrink-0'}`}>
            {/* Stays mounted while the camera is off, because it also plays the sound. */}
            <video ref={ref} autoPlay playsInline muted={self} aria-label={`${name}'s video`}
                className={`absolute inset-0 size-full ${screen ? 'object-contain' : 'object-cover'} ${self && !screen ? '-scale-x-100' : ''} ${video ? '' : 'opacity-0'}`} />
            {!video && (
                <span aria-hidden className="absolute inset-0 grid place-items-center">
                    <span className="grid size-12 place-items-center rounded-full bg-surface text-lg font-semibold text-muted uppercase">{name.slice(0, 1)}</span>
                </span>
            )}
            <span className="absolute bottom-1.5 left-1.5 flex max-w-[90%] items-center gap-1.5 rounded-md bg-black/60 px-2 py-0.5 text-xs text-white">
                {!mic && <MicOff size={12} aria-label="Muted" className="shrink-0" />}
                <span className="truncate">{name}{note && ` · ${note}`}</span>
            </span>
        </li>
    );
}

function Control({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
    return <Button variant="outline" className="size-10 !px-0" aria-label={label} title={label} onClick={onClick}>{children}</Button>;
}

export function CallPanel({ call }: { call: CallControls }) {
    const [expanded, setExpanded] = useState(false);
    const { local, remotes, peers, me, status } = call;
    const track = local.screen ?? local.camera;
    const preview = useMemo(() => (track ? new MediaStream([track]) : null), [track]);
    if (status === 'idle') return null;

    const others = peers.filter(p => p.id !== me);
    return (
        <section aria-label="Video call" className={`flex shrink-0 flex-col gap-2 border-b border-line bg-surface p-2 ${expanded ? 'h-[70vh]' : 'h-52'}`}>
            <ul className={`min-h-0 flex-1 gap-2 ${expanded ? 'grid auto-rows-fr grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]' : 'flex overflow-x-auto'}`}>
                <Tile self name="You" stream={preview} video={!!track} mic={local.mic} screen={!!local.screen} expanded={expanded} note={status === 'joining' ? 'joining…' : undefined} />
                {others.map(p => {
                    const remote = remotes[p.id];
                    const state = remote?.state ?? 'connecting';
                    const note = state === 'connected' ? (p.screen ? 'sharing screen' : undefined) : state === 'failed' ? 'cannot connect, retrying…' : 'connecting…';
                    return (
                        <Tile key={p.id} name={p.name} stream={remote?.stream ?? null} video={(p.cam || p.screen) && state === 'connected'}
                            mic={p.mic} screen={p.screen} expanded={expanded} note={note} />
                    );
                })}
            </ul>
            <div className="flex items-center justify-center gap-2">
                <Control label={local.mic ? 'Mute' : 'Unmute'} onClick={call.toggleMic}>
                    {local.mic ? <Mic size={17} /> : <MicOff size={17} className="text-danger" />}
                </Control>
                <Control label={local.camera ? 'Turn camera off' : 'Turn camera on'} onClick={call.toggleCamera}>
                    {local.camera ? <Video size={17} /> : <VideoOff size={17} className="text-danger" />}
                </Control>
                <Control label={local.screen ? 'Stop sharing screen' : 'Share screen'} onClick={call.toggleScreen}>
                    <MonitorUp size={17} className={local.screen ? 'text-ok' : ''} />
                </Control>
                <Control label={expanded ? 'Make smaller' : 'Make larger'} onClick={() => setExpanded(v => !v)}>
                    {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
                </Control>
                <Button className="min-h-10 !bg-danger !text-bg" onClick={call.leave}><PhoneOff size={16} /> Leave</Button>
            </div>
        </section>
    );
}
