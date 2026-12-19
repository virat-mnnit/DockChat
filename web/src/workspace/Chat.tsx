import { diffLines } from 'diff';
import { Check, MessageSquare, RotateCw, Send, Sparkles, Square, X } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Message, ProjectFile } from '../../../shared/contract.ts';
import { Button, EmptyState, inputClass, useToast } from '../components/ui.tsx';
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
        <div className="mt-2 space-y-2 rounded-lg border border-ai/50 p-2">
            <p className="text-xs font-medium text-ai">Suggested changes</p>
            {proposal.files.map(f => (
                <details key={f.path}>
                    <summary className="cursor-pointer font-mono text-xs">
                        {f.path} <span className="text-muted">{f.baseVersion === 0 ? 'new' : 'modified'}</span>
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

const Item = memo(function Item({ message, mine, files, canEdit }: { message: Message; mine: boolean; files: ProjectFile[]; canEdit: boolean }) {
    const ai = message.kind === 'ai';
    return (
        <li className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
            <span className={`mb-1 text-xs ${ai ? 'text-ai' : 'text-muted'}`}>
                {mine ? 'You' : message.senderName} · {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
            <div className={`rounded-xl px-3 py-2 ${ai ? 'w-full border border-line bg-surface' : mine ? 'max-w-[85%] bg-accent/20' : 'max-w-[85%] bg-raised'}`}>
                <Text>{message.text}</Text>
                {message.proposal && <ProposalCard message={message} files={files} canEdit={canEdit} />}
            </div>
        </li>
    );
});

export function Chat({ state }: { state: ProjectState }) {
    const { messages, pending, aiText, files, canEdit, connected } = state;
    const { user } = useAuth();
    const [draft, setDraft] = useState('');
    const list = useRef<HTMLDivElement>(null);
    const atBottom = useRef(true);

    // Follow new messages only if the reader is already at the bottom.
    useEffect(() => {
        if (atBottom.current && list.current) list.current.scrollTop = list.current.scrollHeight;
    }, [messages, pending, aiText]);

    const submit = () => {
        const text = draft.trim();
        if (!text || !connected) return;
        atBottom.current = true;
        state.send(text);
        setDraft('');
    };

    return (
        <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
            <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-3"
                onScroll={e => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
                {state.hasOlder && <Button variant="ghost" className="mb-2 w-full" onClick={state.loadOlder}>Load older messages</Button>}
                {messages.length === 0 && pending.length === 0 && aiText === null && (
                    <EmptyState icon={<MessageSquare size={22} />} title="Start the conversation">
                        Try <code className="font-mono">@ai create a small web server</code>
                    </EmptyState>
                )}
                <ul className="space-y-3">
                    {messages.map(m => <Item key={m.id} message={m} mine={m.senderId === user?.id} files={files} canEdit={canEdit} />)}
                    {pending.map(p => (
                        <li key={p.clientId} className="flex flex-col items-end">
                            <div className="max-w-[85%] rounded-xl bg-accent/10 px-3 py-2 text-sm">{p.text}</div>
                            {p.failed
                                ? <button type="button" className="mt-1 flex items-center gap-1 text-xs text-danger" onClick={() => state.send(p.text, p.clientId)}><RotateCw size={12} /> Not sent. Retry</button>
                                : <span className="mt-1 text-xs text-muted">Sending…</span>}
                        </li>
                    ))}
                    {aiText !== null && (
                        <li className="rounded-xl border border-ai/40 bg-surface px-3 py-2">
                            <p className="mb-1 flex items-center gap-1 text-xs text-ai"><Sparkles size={12} /> DockChat AI is writing…</p>
                            {/* File blocks are shown as a suggestion card once complete. */}
                            <Text>{aiText.split('<<<FILE')[0]!}</Text>
                            {canEdit && <Button variant="ghost" onClick={state.cancelAi}><Square size={13} /> Stop</Button>}
                        </li>
                    )}
                </ul>
            </div>
            <div className="border-t border-line p-2">
                {canEdit ? (
                    <div className="flex items-end gap-2">
                        <textarea aria-label="Message" rows={2} maxLength={4000} value={draft} onChange={e => setDraft(e.target.value)}
                            placeholder={connected ? 'Message, or @ai to ask the assistant' : 'Connecting…'}
                            className={`${inputClass} resize-none py-2`}
                            onKeyDown={e => {
                                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                                    e.preventDefault();
                                    submit();
                                }
                            }} />
                        <Button onClick={submit} disabled={!draft.trim() || !connected} aria-label="Send message" className="min-h-10"><Send size={17} /></Button>
                    </div>
                ) : <p className="p-2 text-center text-sm text-muted">You have view-only access.</p>}
            </div>
        </section>
    );
}
