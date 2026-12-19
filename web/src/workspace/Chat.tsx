import { diffLines } from 'diff';
import { ArrowUp, Check, MessageSquare, RotateCw, Sparkles, Square, X } from 'lucide-react';
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Message, ProjectFile } from '../../../shared/contract.ts';
import { Button, EmptyState, useToast } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import type { ProjectState } from './useProject.ts';

// react-markdown does not render raw HTML, so message text cannot inject markup.
const Text = ({ children }: { children: string }) => (
    <div className="markdown text-sm"><Markdown remarkPlugins={[remarkGfm]}>{children}</Markdown></div>
);

function Diff({ before, after }: { before: string; after: string }) {
    return (
        <pre className="max-h-64 overflow-auto rounded-lg bg-bg p-2 font-mono text-xs">
            {diffLines(before, after).map((part, i) => (
                <div key={i} className={part.added ? 'bg-ok/15 text-ok' : part.removed ? 'bg-danger/15 text-danger' : 'text-muted'}>
                    {part.value.replace(/\n$/, '').split('\n').map(line => `${part.added ? '+' : part.removed ? '-' : ' '} ${line}`).join('\n')}
                </div>
            ))}
        </pre>
    );
}

function ProposalCard({ message, files, canEdit }: { message: Message; files: ProjectFile[]; canEdit: boolean }) {
    const [busy, setBusy] = useState(false);
    const toast = useToast();
    const proposal = message.proposal!;
    const act = async (action: 'accept' | 'discard') => {
        setBusy(true);
        await api(`/projects/${message.projectId}/proposals/${message.id}/${action}`, 'POST').catch(e => toast(e.message));
        setBusy(false);
    };

    return (
        <div className="mt-2 space-y-2 rounded-lg border border-line bg-surface p-3">
            <p className="text-xs font-medium text-muted">Suggested changes</p>
            {proposal.files.map(f => (
                <details key={f.path}>
                    <summary className="cursor-pointer font-mono text-xs">
                        {f.path} <span className={f.deleted ? 'text-danger' : 'text-muted'}>{f.deleted ? 'delete' : f.baseVersion === 0 ? 'new' : 'modified'}</span>
                    </summary>
                    {proposal.status === 'pending'
                        ? <Diff before={files.find(x => x.path === f.path)?.content ?? ''} after={f.content} />
                        : <pre className="max-h-64 overflow-auto rounded-lg bg-bg p-2 font-mono text-xs">{f.content}</pre>}
                </details>
            ))}
            {proposal.status !== 'pending' ? (
                <p className="text-xs text-muted">{proposal.status === 'applied' ? 'Applied' : 'Discarded'}</p>
            ) : canEdit && (
                <div className="flex gap-2">
                    <Button variant="ok" disabled={busy} onClick={() => act('accept')}><Check size={15} /> Accept</Button>
                    <Button variant="outline" disabled={busy} onClick={() => act('discard')}><X size={15} /> Discard</Button>
                </div>
            )}
        </div>
    );
}

const Avatar = ({ name, ai }: { name: string; ai?: boolean }) => (
    <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold uppercase ${ai ? 'bg-ai/15 text-ai' : 'bg-raised text-muted'}`}>
        {ai ? <Sparkles size={13} /> : name.slice(0, 1)}
    </span>
);

function Row({ name, ai, meta, children }: { name: string; ai?: boolean; meta?: string; children: ReactNode }) {
    return (
        <li className="flex gap-3">
            <Avatar name={name} ai={ai} />
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{name} {meta && <span className="ml-1 text-xs font-normal text-muted">{meta}</span>}</p>
                {children}
            </div>
        </li>
    );
}

const Item = memo(function Item({ message, mine, files, canEdit }: { message: Message; mine: boolean; files: ProjectFile[]; canEdit: boolean }) {
    return (
        <Row name={mine ? 'You' : message.senderName} ai={message.kind === 'ai'}
            meta={new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}>
            <Text>{message.text}</Text>
            {message.proposal && <ProposalCard message={message} files={files} canEdit={canEdit} />}
        </Row>
    );
});

const suggestions = ['@ai create a small web server', '@ai explain the files in this project', '@ai what has happened in this chat?'];

export function Chat({ state }: { state: ProjectState }) {
    const { messages, pending, aiText, aiSteps, files, canEdit, connected } = state;
    const { user } = useAuth();
    const [draft, setDraft] = useState('');
    const list = useRef<HTMLDivElement>(null);
    const atBottom = useRef(true);

    // Follow new messages only if the reader is already at the bottom.
    useEffect(() => {
        if (atBottom.current && list.current) list.current.scrollTop = list.current.scrollHeight;
    }, [messages, pending, aiText, aiSteps]);

    const submit = () => {
        const text = draft.trim();
        if (!text || !connected) return;
        atBottom.current = true;
        state.send(text);
        setDraft('');
    };

    return (
        <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
            <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 py-5"
                onScroll={e => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
                {state.hasOlder && <Button variant="ghost" className="mb-3 w-full" onClick={state.loadOlder}>Load older messages</Button>}
                {messages.length === 0 && pending.length === 0 && aiText === null && (
                    <EmptyState icon={<MessageSquare size={20} />} title="Start the conversation">
                        Write to your team, or ask the assistant.
                        {canEdit && <span className="mt-4 flex flex-col gap-2">
                            {suggestions.map(text => <button key={text} type="button" className="rounded-lg border border-line px-3 py-2 text-left text-xs text-fg hover:bg-raised" onClick={() => setDraft(text)}>{text}</button>)}
                        </span>}
                    </EmptyState>
                )}
                <ul className="space-y-5">
                    {messages.map(m => <Item key={m.id} message={m} mine={m.senderId === user?.id} files={files} canEdit={canEdit} />)}
                    {pending.map(p => (
                        <Row key={p.clientId} name="You">
                            <p className="text-sm text-muted">{p.text}</p>
                            {p.failed
                                ? <button type="button" className="mt-1 flex items-center gap-1 text-xs text-danger" onClick={() => state.send(p.text, p.clientId)}><RotateCw size={12} /> Not sent. Retry</button>
                                : <span className="text-xs text-muted">Sending…</span>}
                        </Row>
                    ))}
                    {aiText !== null && (
                        <Row name="DockChat AI" ai meta="working…">
                            {aiSteps.length > 0 && (
                                <ol aria-label="Plan" className="my-1 space-y-1">
                                    {aiSteps.map((step, i) => (
                                        <li key={i} className={`flex items-start gap-2 text-sm ${step.status === 'todo' ? 'text-muted' : ''}`}>
                                            {step.status === 'done' ? <Check size={15} className="mt-0.5 shrink-0 text-ok" />
                                                : <span aria-hidden className={`mx-1 mt-1.5 size-1.5 shrink-0 rounded-full ${step.status === 'doing' ? 'animate-pulse bg-ai' : 'bg-line'}`} />}
                                            {step.title}<span className="sr-only"> ({step.status})</span>
                                        </li>
                                    ))}
                                </ol>
                            )}
                            {/* Plan and file blocks are shown as a checklist and a suggestion card. */}
                            <Text>{aiText.split('<<<')[0]!}</Text>
                            {aiText === '' && <p className="animate-pulse text-sm text-muted">Thinking…</p>}
                            {[...aiText.matchAll(/<<<FILE ([^\n>]+)>>>/g)].map(([, path]) => <p key={path} className="font-mono text-xs text-muted">Writing {path}</p>)}
                            {canEdit && <Button variant="ghost" className="mt-1" onClick={state.cancelAi}><Square size={12} /> Stop</Button>}
                        </Row>
                    )}
                </ul>
            </div>
            <div className="p-3">
                {canEdit ? (
                    <div className="rounded-2xl border border-line bg-surface p-2 transition focus-within:border-muted/60">
                        <textarea aria-label="Message" rows={2} maxLength={4000} value={draft} onChange={e => setDraft(e.target.value)}
                            placeholder={connected ? 'Send a message…' : 'Connecting…'}
                            className="w-full resize-none bg-transparent px-2 py-1 text-sm outline-none placeholder:text-muted"
                            onKeyDown={e => {
                                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                                    e.preventDefault();
                                    submit();
                                }
                            }} />
                        <div className="flex items-center justify-between">
                            <Button variant="ghost" onClick={() => setDraft(d => (/@ai\b/i.test(d) ? d : `@ai ${d}`))}><Sparkles size={14} /> Ask AI</Button>
                            <Button onClick={submit} disabled={!draft.trim() || !connected} aria-label="Send message" className="size-9 !rounded-full !px-0"><ArrowUp size={17} /></Button>
                        </div>
                    </div>
                ) : <p className="p-2 text-center text-sm text-muted">You have view-only access.</p>}
            </div>
        </section>
    );
}
