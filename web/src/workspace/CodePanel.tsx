import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import CodeMirror from '@uiw/react-codemirror';
import { ChevronRight, FileCode, FilePlus, Save, Trash2 } from 'lucide-react';
import { memo, useState, type FormEvent } from 'react';
import type { ProjectFile } from '../../../shared/contract.ts';
import { Button, Dialog, EmptyState, Field, useTheme, useToast } from '../components/ui.tsx';
import { api } from '../lib/api.ts';

function language(path: string) {
    if (/\.[cm]?[jt]sx?$/.test(path)) return [javascript({ jsx: true, typescript: /tsx?$/.test(path) })];
    if (path.endsWith('.json')) return [json()];
    if (path.endsWith('.css')) return [css()];
    if (path.endsWith('.html')) return [html()];
    if (path.endsWith('.md')) return [markdown()];
    return [];
}

interface TreeProps { files: ProjectFile[]; selected?: string; unsaved: object; onSelect(path: string): void; prefix?: string }

/** Folders come from the file paths; each level lists its folders first, then its files. */
function Tree({ files, prefix = '', ...props }: TreeProps) {
    const inside = files.filter(f => f.path.startsWith(prefix)).map(f => f.path.slice(prefix.length));
    const folders = [...new Set(inside.filter(p => p.includes('/')).map(p => p.split('/')[0]!))].sort();
    const names = inside.filter(p => !p.includes('/')).sort();
    const row = 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-mono text-xs hover:bg-raised';
    return (
        <ul>
            {folders.map(name => (
                <li key={name}>
                    <details open className="group">
                        <summary className={`${row} cursor-pointer list-none text-muted`}>
                            <ChevronRight size={13} className="shrink-0 transition group-open:rotate-90" aria-hidden />
                            <span className="truncate">{name}</span>
                        </summary>
                        <div className="ml-3 border-l border-line pl-1">
                            <Tree files={files} prefix={`${prefix}${name}/`} {...props} />
                        </div>
                    </details>
                </li>
            ))}
            {names.map(name => {
                const path = prefix + name;
                return (
                    <li key={path}>
                        <button type="button" onClick={() => props.onSelect(path)} title={path}
                            className={`${row} ${path === props.selected ? 'bg-raised text-fg' : 'text-muted'}`}>
                            <FileCode size={13} className="shrink-0" aria-hidden />
                            <span className="truncate">{name}</span>
                            {path in props.unsaved && <span aria-label="unsaved" className="ml-auto size-2 shrink-0 rounded-full bg-accent" />}
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}

interface Props { projectId: string; files: ProjectFile[]; canEdit: boolean; reload(): void }

export const CodePanel = memo(function CodePanel({ projectId, files, canEdit, reload }: Props) {
    const [selected, setSelected] = useState<string | null>(null);
    // Unsaved edits, each remembering the version they were based on.
    const [drafts, setDrafts] = useState<Record<string, { content: string; base: number }>>({});
    const [adding, setAdding] = useState(false);
    const toast = useToast();
    const theme = useTheme();

    const file = files.find(f => f.path === selected) ?? files[0];
    const draft = file && drafts[file.path];
    const stale = !!draft && draft.base !== file!.version;
    const discard = (path: string) => setDrafts(({ [path]: _removed, ...rest }) => rest);
    const base = `/projects/${projectId}/files`;

    async function save() {
        if (!file || !draft) return;
        try {
            await api(base, 'PUT', { path: file.path, content: draft.content, baseVersion: draft.base });
            await reload();
            discard(file.path);
        } catch (e) {
            toast((e as Error).message);
        }
    }

    async function add(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const path = String(new FormData(event.currentTarget).get('path')).trim();
        try {
            await api(base, 'PUT', { path, content: '', baseVersion: 0 });
            await reload();
            setSelected(path);
            setAdding(false);
        } catch (e) {
            toast((e as Error).message);
        }
    }

    async function remove(path: string) {
        if (!confirm(`Delete ${path}? This cannot be undone.`)) return;
        await api(`${base}?path=${encodeURIComponent(path)}`, 'DELETE').then(() => { discard(path); reload(); }).catch(e => toast(e.message));
    }

    return (
        <section aria-label="Code" className="flex h-full min-h-0">
            <nav aria-label="Files" className="flex w-44 shrink-0 flex-col border-r border-line px-1.5">
                <div className="flex items-center justify-between px-2 py-1">
                    <span className="text-xs text-muted">Files</span>
                    {canEdit && <Button variant="ghost" onClick={() => setAdding(true)} aria-label="New file"><FilePlus size={15} /></Button>}
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                    <Tree files={files} selected={file?.path} unsaved={drafts} onSelect={setSelected} />
                </div>
            </nav>
            <div className="flex min-w-0 flex-1 flex-col">
                {!file ? (
                    <EmptyState icon={<FileCode size={22} />} title="No files yet">Ask @ai for some code and accept it, or add a file.</EmptyState>
                ) : (
                    <>
                        <div className="flex items-center gap-2 border-b border-line px-3 py-1">
                            <span className="mr-auto truncate font-mono text-xs">{file.path}</span>
                            {canEdit && <>
                                <Button variant="ghost" onClick={save} disabled={!draft || stale} title="Save (Ctrl+S)"><Save size={15} /> Save</Button>
                                <Button variant="danger" onClick={() => remove(file.path)} aria-label={`Delete ${file.path}`}><Trash2 size={15} /></Button>
                            </>}
                        </div>
                        {stale && (
                            <div role="alert" className="flex items-center gap-2 bg-danger/10 px-3 py-1 text-xs">
                                <span className="mr-auto">Someone else changed this file. Copy anything you need, then load their version.</span>
                                <Button variant="outline" onClick={() => discard(file.path)}>Load latest</Button>
                            </div>
                        )}
                        <div className="min-h-0 flex-1 overflow-hidden" onKeyDown={e => {
                            if ((e.ctrlKey || e.metaKey) && e.key === 's') {
                                e.preventDefault();
                                void save();
                            }
                        }}>
                            <CodeMirror key={file.path} value={draft?.content ?? file.content} height="100%" className="h-full text-sm" theme={theme}
                                extensions={language(file.path)} editable={canEdit} aria-label={`Editor for ${file.path}`}
                                onChange={content => {
                                    if (content === file.content) discard(file.path);
                                    else setDrafts(d => ({ ...d, [file.path]: { content, base: d[file.path]?.base ?? file.version } }));
                                }} />
                        </div>
                    </>
                )}
            </div>
            <Dialog open={adding} title="New file" onClose={() => setAdding(false)}>
                <form onSubmit={add} className="space-y-4">
                    <Field label="File path" name="path" placeholder="src/index.js" hint="Add a / to create folders" required autoFocus />
                    <Button type="submit" className="w-full">Add file</Button>
                </form>
            </Dialog>
        </section>
    );
});
