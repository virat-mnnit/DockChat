import { FolderPlus, Plus, Users } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ProjectSummary } from '../../../shared/contract.ts';
import { Button, Dialog, EmptyState, Field, inputClass, Logo, Skeleton, UserMenu, useToast } from '../components/ui.tsx';
import { api } from '../lib/api.ts';

export function Dashboard() {
    const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [search, setSearch] = useState('');
    const [creating, setCreating] = useState(false);
    const [busy, setBusy] = useState(false);
    const navigate = useNavigate();
    const toast = useToast();

    const load = () => {
        setFailed(false);
        api<ProjectSummary[]>('/projects').then(setProjects).catch(() => setFailed(true));
    };
    useEffect(load, []);

    async function create(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setBusy(true);
        try {
            const name = new FormData(event.currentTarget).get('name');
            const project = await api<ProjectSummary>('/projects', 'POST', { name });
            navigate(`/projects/${project.id}`);
        } catch (e) {
            toast((e as Error).message);
        } finally {
            setBusy(false);
        }
    }

    const visible = projects?.filter(p => p.name.toLowerCase().includes(search.toLowerCase()));

    return (
        <div className="min-h-full">
            <header className="flex items-center justify-between border-b border-line bg-surface px-4 py-2">
                <Logo />
                <UserMenu />
            </header>
            <main className="mx-auto max-w-5xl p-4 sm:p-8">
                <div className="flex flex-wrap items-center gap-3">
                    <h1 className="mr-auto text-2xl font-semibold">Projects</h1>
                    <input aria-label="Search projects" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} className={`${inputClass} !w-56`} />
                    <Button onClick={() => setCreating(true)}><Plus size={16} /> New project</Button>
                </div>

                {failed ? (
                    <div className="mt-8 text-center">
                        <p className="text-muted">Projects could not be loaded.</p>
                        <Button variant="outline" onClick={load} className="mt-3">Try again</Button>
                    </div>
                ) : !visible ? (
                    <div className="mt-6 grid gap-4 sm:grid-cols-3">{[1, 2, 3].map(i => <Skeleton key={i} className="h-28" />)}</div>
                ) : visible.length === 0 ? (
                    <div className="mt-16">
                        <EmptyState icon={<FolderPlus size={24} />} title={search ? 'No matching projects' : 'No projects yet'}>
                            {!search && 'Create one to start chatting and building.'}
                        </EmptyState>
                    </div>
                ) : (
                    <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {visible.map(p => (
                            <li key={p.id}>
                                <Link to={`/projects/${p.id}`} className="block rounded-xl border border-line bg-surface p-5 transition hover:border-accent">
                                    <h2 className="truncate font-semibold">{p.name}</h2>
                                    <p className="mt-3 flex items-center gap-2 text-sm text-muted">
                                        <Users size={14} aria-hidden /> {p.memberCount} {p.memberCount === 1 ? 'member' : 'members'}
                                        <span className="ml-auto rounded-full bg-raised px-2 py-0.5 text-xs">{p.role}</span>
                                    </p>
                                    <p className="mt-1 text-xs text-muted">Updated {new Date(p.updatedAt).toLocaleDateString()}</p>
                                </Link>
                            </li>
                        ))}
                    </ul>
                )}
            </main>
            <Dialog open={creating} title="New project" onClose={() => setCreating(false)}>
                <form onSubmit={create} className="space-y-4">
                    <Field label="Project name" name="name" required maxLength={50} autoFocus />
                    <Button type="submit" disabled={busy} className="w-full">{busy ? 'Creating…' : 'Create project'}</Button>
                </form>
            </Dialog>
        </div>
    );
}
