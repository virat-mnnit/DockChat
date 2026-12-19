import type { WebContainerProcess } from '@webcontainer/api';
import { Monitor, Play, Sparkles, Square } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import type { ProjectFile } from '../../../shared/contract.ts';
import { Button, EmptyState } from '../components/ui.tsx';
import { getContainer, toTree } from '../lib/webcontainer.ts';

type Status = 'idle' | 'starting' | 'installing' | 'running';
const ansi = /\x1b\[[0-9;?]*[a-zA-Z]/g;

export const Output = memo(function Output({ files, onFix }: { files: ProjectFile[]; onFix?: (message: string) => void }) {
    const [status, setStatus] = useState<Status>('idle');
    const [log, setLog] = useState('');
    const [url, setUrl] = useState('');
    const process = useRef<WebContainerProcess | null>(null);
    const unsubscribe = useRef<() => void>(() => {});
    const run = useRef(0); // lets a newer run or Stop cancel an older one
    const terminal = useRef<HTMLPreElement>(null);

    const append = (text: string) => setLog(current => (current + text.replace(ansi, '')).slice(-20_000));
    const pipe = (p: WebContainerProcess) => void p.output.pipeTo(new WritableStream({ write: append })).catch(() => {});

    const stop = () => {
        run.current++;
        process.current?.kill();
        process.current = null;
        unsubscribe.current();
        setUrl('');
        setStatus('idle');
    };
    useEffect(() => stop, []);
    useEffect(() => { terminal.current?.scrollTo(0, terminal.current.scrollHeight); }, [log]);

    async function start() {
        stop();
        const current = run.current;
        setLog('');
        if (!files.some(f => f.path === 'package.json')) return setLog('Add a package.json with a "start" script first.');
        try {
            setStatus('starting');
            const container = await getContainer();
            // Remove what a previous run or project left behind, keeping installed packages.
            for (const name of await container.fs.readdir('/')) {
                if (name !== 'node_modules') await container.fs.rm(name, { recursive: true, force: true });
            }
            await container.mount(toTree(files));
            if (current !== run.current) return;

            setStatus('installing');
            const install = await container.spawn('npm', ['install']);
            process.current = install;
            pipe(install);
            // The app must not start until installation has finished.
            const code = await install.exit;
            if (current !== run.current) return;
            if (code !== 0) throw new Error(`npm install failed (exit ${code})`);

            unsubscribe.current = container.on('server-ready', (_port, readyUrl) => setUrl(readyUrl));
            const app = await container.spawn('npm', ['run', 'start']);
            process.current = app;
            pipe(app);
            setStatus('running');
            const exit = await app.exit;
            if (current === run.current) {
                append(`\nProcess exited with code ${exit}\n`);
                setStatus('idle');
            }
        } catch (e) {
            if (current !== run.current) return;
            append(`\n${(e as Error).message}\nWebContainers need a Chromium-based browser or Firefox, and access to stackblitz.com.\n`);
            setStatus('idle');
        }
    }

    const busy = status !== 'idle';
    const failed = /\berror\b|ERR!|exited with code [1-9]/i.test(log);
    const askForFix = () => onFix?.(`@ai The app failed when I pressed Run. Fix it.\n\n\`\`\`\n${log.slice(-3000)}\n\`\`\``);
    return (
        <section aria-label="Preview" className="flex h-full min-h-0 flex-col">
            <div className="flex items-center gap-2 border-b border-line px-3 py-1.5">
                <span className="mr-auto text-xs text-muted" aria-live="polite">{busy ? `${status}…` : 'Not running'}</span>
                {failed && onFix && <Button variant="outline" onClick={askForFix}><Sparkles size={14} /> Fix with AI</Button>}
                <Button variant="ok" onClick={start} disabled={status === 'starting' || status === 'installing'}><Play size={14} /> {status === 'running' ? 'Restart' : 'Run'}</Button>
                {busy && <Button variant="outline" onClick={stop}><Square size={13} /> Stop</Button>}
            </div>
            <div className="min-h-0 flex-1">
                {url
                    ? <iframe title="App preview" src={url} className="size-full bg-white" />
                    : <EmptyState icon={<Monitor size={22} />} title="No preview yet">Press Run to start the project in your browser.</EmptyState>}
            </div>
            {/* The terminal appears only once there is something to show. */}
            <pre ref={terminal} aria-label="Terminal output" className={`h-40 shrink-0 overflow-auto border-t border-line bg-surface p-3 font-mono text-xs whitespace-pre-wrap text-muted ${log ? '' : 'hidden'}`}>{log}</pre>
        </section>
    );
});
