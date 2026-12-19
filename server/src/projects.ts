import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Member, ProjectDetail, ProjectSummary, Role } from '../../shared/contract.ts';
import { publicUser } from './auth.ts';
import { AppError, conflict, forbidden, notFound } from './errors.ts';
import type { Store } from './store/types.ts';

export const MAX_FILE = 200_000;
export const filePath = z.string().max(200).regex(/^[\w@.-]+(\/[\w@.-]+)*$/, 'Invalid file path')
    .refine(path => !path.split('/').some(part => part === '.' || part === '..' || part === 'node_modules'), 'Invalid file path');

const rank: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

/** The single authorization check. Non-members get 404 so project ids reveal nothing. */
export async function authorize(store: Store, projectId: string, userId: string, needed: Role = 'viewer') {
    const project = await store.project(projectId);
    const role = project?.members.find(m => m.userId === userId)?.role;
    if (!project || !role) throw notFound();
    if (rank[role] < rank[needed]) throw forbidden();
    return { project, role };
}

export interface Notify {
    filesChanged(projectId: string): void;
    messageChanged(projectId: string, messageId: string): Promise<void>;
    membersChanged(projectId: string, removedUserId?: string): void;
}

export function projectRoutes(store: Store, notify: Notify) {
    const router = Router();
    const uid = (res: Response): string => res.locals.auth.userId;
    const param = z.string().min(1).max(64);

    router.get('/', async (_req, res) => {
        const projects = await store.projectsFor(uid(res));
        res.json(projects.map((p): ProjectSummary => ({
            id: p.id, name: p.name, updatedAt: p.updatedAt, memberCount: p.members.length,
            role: p.members.find(m => m.userId === uid(res))!.role,
        })));
    });

    router.post('/', async (req, res) => {
        const { name } = z.object({ name: z.string().trim().min(1, 'Enter a project name').max(50) }).parse(req.body);
        const project = await store.createProject(name, uid(res));
        res.status(201).json({ id: project.id, name: project.name, updatedAt: project.updatedAt, memberCount: 1, role: 'owner' } satisfies ProjectSummary);
    });

    router.get('/:id', async (req, res) => {
        const { project, role } = await authorize(store, param.parse(req.params.id), uid(res));
        const users = await store.usersByIds(project.members.map(m => m.userId));
        const members: Member[] = users.map(u => ({ ...publicUser(u), role: project.members.find(m => m.userId === u.id)!.role }));
        res.json({ id: project.id, name: project.name, role, members } satisfies ProjectDetail);
    });

    router.delete('/:id', async (req, res) => {
        const { project } = await authorize(store, param.parse(req.params.id), uid(res), 'owner');
        await store.deleteProject(project.id);
        notify.membersChanged(project.id);
        res.status(204).end();
    });

    router.put('/:id/members', async (req, res) => {
        const { project } = await authorize(store, param.parse(req.params.id), uid(res), 'owner');
        const body = z.object({ email: z.string().trim().toLowerCase().max(100), role: z.enum(['editor', 'viewer']) }).parse(req.body);
        const user = await store.userByEmail(body.email);
        if (!user) throw new AppError(404, 'No account uses that email');
        if (user.id === project.ownerId) throw conflict('The owner already has access');
        await store.setMember(project.id, user.id, body.role);
        notify.membersChanged(project.id);
        res.status(204).end();
    });

    router.delete('/:id/members/:userId', async (req, res) => {
        const userId = param.parse(req.params.userId);
        const self = userId === uid(res);
        const { project } = await authorize(store, param.parse(req.params.id), uid(res), self ? 'viewer' : 'owner');
        if (userId === project.ownerId) throw conflict('The owner cannot be removed');
        await store.removeMember(project.id, userId);
        notify.membersChanged(project.id, userId);
        res.status(204).end();
    });

    router.get('/:id/messages', async (req, res) => {
        const { project } = await authorize(store, param.parse(req.params.id), uid(res));
        const { before } = z.object({ before: z.coerce.number().int().positive().optional() }).parse(req.query);
        res.json(await store.messages(project.id, { before, limit: 50 }));
    });

    router.get('/:id/files', async (req, res) => {
        const { project } = await authorize(store, param.parse(req.params.id), uid(res));
        res.json(await store.files(project.id));
    });

    router.put('/:id/files', async (req, res) => {
        const { project } = await authorize(store, param.parse(req.params.id), uid(res), 'editor');
        const body = z.object({ path: filePath, content: z.string().max(MAX_FILE), baseVersion: z.number().int().min(0) }).parse(req.body);
        const file = await store.writeFile(project.id, body.path, body.content, body.baseVersion);
        if (!file) throw conflict('Someone else changed this file. Reload it before saving.');
        notify.filesChanged(project.id);
        res.json(file);
    });

    router.delete('/:id/files', async (req, res) => {
        const { project } = await authorize(store, param.parse(req.params.id), uid(res), 'editor');
        const { path } = z.object({ path: filePath }).parse(req.query);
        await store.deleteFile(project.id, path);
        notify.filesChanged(project.id);
        res.status(204).end();
    });

    router.post('/:id/proposals/:messageId/:action', async (req, res) => {
        const { project } = await authorize(store, param.parse(req.params.id), uid(res), 'editor');
        const action = z.enum(['accept', 'discard']).parse(req.params.action);
        const message = await store.message(project.id, param.parse(req.params.messageId));
        if (!message?.proposal) throw notFound();

        if (action === 'accept') {
            const versions = new Map((await store.files(project.id)).map(f => [f.path, f.version]));
            const stale = message.proposal.files.filter(f => (versions.get(f.path) ?? 0) !== f.baseVersion);
            if (stale.length) throw conflict(`Changed since the AI replied: ${stale.map(f => f.path).join(', ')}. Ask again.`);
        }
        if (!(await store.moveProposal(message.id, 'pending', action === 'accept' ? 'applied' : 'discarded'))) {
            throw conflict('This suggestion was already handled');
        }
        if (action === 'accept') {
            for (const f of message.proposal.files) {
                if (f.deleted) await store.deleteFile(project.id, f.path);
                else await store.writeFile(project.id, f.path, f.content, f.baseVersion);
            }
            notify.filesChanged(project.id);
        }
        await notify.messageChanged(project.id, message.id);
        res.status(204).end();
    });

    return router;
}
