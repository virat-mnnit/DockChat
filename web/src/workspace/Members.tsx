import { Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ProjectDetail } from '../../../shared/contract.ts';
import { Button, Dialog, Field, inputClass, useToast } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';

export function Members({ project, open, onClose, onChange }: { project: ProjectDetail; open: boolean; onClose(): void; onChange(): void }) {
    const { user } = useAuth();
    const [busy, setBusy] = useState(false);
    const toast = useToast();
    const navigate = useNavigate();
    const owner = project.role === 'owner';
    const base = `/projects/${project.id}`;

    async function attempt(action: () => Promise<unknown>) {
        setBusy(true);
        try {
            await action();
        } catch (e) {
            toast((e as Error).message);
        }
        setBusy(false);
    }

    const invite = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        void attempt(async () => {
            await api(`${base}/members`, 'PUT', Object.fromEntries(new FormData(form)));
            form.reset();
            onChange();
        });
    };

    return (
        <Dialog open={open} title="Members" onClose={onClose}>
            <ul className="space-y-1">
                {project.members.map(m => (
                    <li key={m.id} className="flex items-center gap-2 rounded-lg bg-raised px-3 py-2">
                        <div className="mr-auto min-w-0">
                            <p className="truncate text-sm font-medium">{m.name}</p>
                            <p className="truncate text-xs text-muted">{m.email}</p>
                        </div>
                        <span className="text-xs text-muted">{m.role}</span>
                        {owner && m.role !== 'owner' && (
                            <Button variant="danger" disabled={busy} aria-label={`Remove ${m.name}`}
                                onClick={() => attempt(async () => { await api(`${base}/members/${m.id}`, 'DELETE'); onChange(); })}><Trash2 size={15} /></Button>
                        )}
                    </li>
                ))}
            </ul>
            {owner ? (
                <>
                    <form onSubmit={invite} className="mt-4 space-y-3 border-t border-line pt-4">
                        <Field label="Add by email" name="email" type="email" required hint="They need a DockChat account." />
                        <div className="flex gap-2">
                            <select name="role" aria-label="Role" className={inputClass}>
                                <option value="editor">Editor: chat and edit</option>
                                <option value="viewer">Viewer: read only</option>
                            </select>
                            <Button type="submit" disabled={busy}>Add</Button>
                        </div>
                    </form>
                    <Button variant="danger" className="mt-4" disabled={busy} onClick={() => {
                        if (confirm(`Delete "${project.name}" with all its messages and files? This cannot be undone.`)) {
                            void attempt(async () => { await api(base, 'DELETE'); navigate('/projects'); });
                        }
                    }}>Delete project</Button>
                </>
            ) : (
                <Button variant="danger" className="mt-4" disabled={busy}
                    onClick={() => attempt(async () => { await api(`${base}/members/${user!.id}`, 'DELETE'); navigate('/projects'); })}>Leave project</Button>
            )}
        </Dialog>
    );
}
