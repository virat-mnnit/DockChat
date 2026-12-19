import { ArrowLeft, PanelRight, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Skeleton, UserMenu } from '../components/ui.tsx';
import { CallButton, CallPanel } from '../workspace/Call.tsx';
import { Chat } from '../workspace/Chat.tsx';
import { CodePanel } from '../workspace/CodePanel.tsx';
import { Members } from '../workspace/Members.tsx';
import { Output } from '../workspace/Output.tsx';
import { useCall } from '../workspace/useCall.ts';
import { useProject } from '../workspace/useProject.ts';

const tabs = ['Chat', 'Code', 'Preview'] as const;

export function Workspace() {
    const { projectId } = useParams();
    // The key resets all workspace state when the project changes.
    return <ProjectWorkspace key={projectId} projectId={projectId!} />;
}

function ProjectWorkspace({ projectId }: { projectId: string }) {
    const state = useProject(projectId);
    const call = useCall(projectId, state.socket);
    const [tab, setTab] = useState<(typeof tabs)[number]>('Chat');
    const [showMembers, setShowMembers] = useState(false);
    const [preview, setPreview] = useState(false);
    const { project } = state;

    if (!project) return <div className="space-y-3 p-4"><Skeleton className="h-12" /><Skeleton className="h-96" /></div>;

    // Panels stay mounted when hidden, so a running app and unsaved edits survive tab changes.
    const panel = (name: (typeof tabs)[number], extra: string, onDesktop = true) =>
        `min-h-0 min-w-0 ${tab === name ? 'block' : 'hidden'} ${onDesktop ? 'lg:block' : 'lg:hidden'} ${extra}`;

    return (
        <div className="flex h-full flex-col">
            <header className="flex items-center gap-2 border-b border-line px-3 py-1.5">
                <Link to="/projects" aria-label="Back to projects" className="rounded-lg p-2 text-muted hover:bg-raised"><ArrowLeft size={17} /></Link>
                <h1 className="truncate text-sm font-medium">{project.name}</h1>
                <span role="status" className={`size-2 rounded-full ${state.connected ? 'bg-ok' : 'bg-danger'}`} title={state.connected ? 'Connected' : 'Reconnecting'}>
                    <span className="sr-only">{state.connected ? 'Connected' : 'Reconnecting'}</span>
                </span>
                <div className="ml-auto flex items-center gap-1">
                    <CallButton call={call} connected={state.connected} />
                    <Button variant="ghost" className="max-lg:hidden" aria-pressed={preview} onClick={() => setPreview(v => !v)}><PanelRight size={15} /> Preview</Button>
                    <Button variant="ghost" onClick={() => setShowMembers(true)}><Users size={15} /> {project.members.length}<span className="sr-only">members</span></Button>
                    <UserMenu />
                </div>
            </header>
            <CallPanel call={call} />
            <nav className="grid grid-cols-3 border-b border-line lg:hidden" aria-label="Panels">
                {tabs.map(name => (
                    <button key={name} type="button" onClick={() => setTab(name)} aria-current={tab === name}
                        className={`min-h-11 text-sm font-medium ${tab === name ? 'border-b-2 border-accent' : 'text-muted'}`}>{name}</button>
                ))}
            </nav>
            <main className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-1 ${preview ? 'lg:grid-cols-[24rem_minmax(0,1fr)_minmax(0,0.8fr)]' : 'lg:grid-cols-[24rem_minmax(0,1fr)]'}`}>
                <div className={panel('Chat', 'border-line lg:border-r')}><Chat state={state} /></div>
                <div className={panel('Code', preview ? 'border-line lg:border-r' : '')}><CodePanel projectId={projectId} files={state.files} canEdit={state.canEdit} reload={state.loadFiles} /></div>
                <div className={panel('Preview', '', preview)}><Output files={state.files} onFix={state.canEdit ? state.send : undefined} /></div>
            </main>
            <Members project={project} open={showMembers} onClose={() => setShowMembers(false)} onChange={state.loadProject} />
        </div>
    );
}
