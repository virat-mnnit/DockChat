import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Message, ProjectFile } from '../../../shared/contract.ts';
import { conflict } from '../errors.ts';
import type { ProjectRecord, Session, Store, UserRecord } from './types.ts';

interface Data {
    users: UserRecord[];
    sessions: Session[];
    projects: (ProjectRecord & { seq: number })[];
    messages: Message[];
    files: (ProjectFile & { projectId: string })[];
}

/** Windows antivirus and indexers can hold a file for a moment, which makes rename fail. */
function replace(from: string, to: string) {
    for (let attempt = 1; ; attempt++) {
        try {
            return renameSync(from, to);
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code ?? '';
            if (attempt === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
    }
}

/** In-process store for local use and tests. Persists to a JSON file when a path is given. */
export function memoryStore(file: string): Store {
    let data: Data = { users: [], sessions: [], projects: [], messages: [], files: [] };
    if (file) {
        try {
            data = JSON.parse(readFileSync(file, 'utf8'));
        } catch (error) {
            // A missing file is a first run; a corrupt one must not be silently overwritten.
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
    }
    const save = () => {
        if (!file) return;
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(`${file}.tmp`, JSON.stringify(data));
        replace(`${file}.tmp`, file);
    };
    const copy = <T>(value: T): T => structuredClone(value);
    const findProject = (id: string) => data.projects.find(p => p.id === id);
    const publicProject = ({ seq: _seq, ...project }: Data['projects'][number]): ProjectRecord => copy(project);
    const touch = (id: string) => {
        const project = findProject(id);
        if (project) project.updatedAt = new Date().toISOString();
    };

    return {
        async createUser(input) {
            if (data.users.some(u => u.email === input.email)) throw conflict('That email is already registered');
            const user = { ...input, id: randomUUID() };
            data.users.push(user);
            save();
            return copy(user);
        },
        async userByEmail(email) { return copy(data.users.find(u => u.email === email) ?? null); },
        async userByProvider(provider, providerId) { return copy(data.users.find(u => u[provider] === providerId) ?? null); },
        async usersByIds(ids) { return copy(data.users.filter(u => ids.includes(u.id))); },

        async createSession(input) {
            const session = { ...input, id: randomUUID() };
            data.sessions = [...data.sessions.filter(s => s.expiresAt > Date.now()), session];
            save();
            return copy(session);
        },
        async session(id) { return copy(data.sessions.find(s => s.id === id && s.expiresAt > Date.now()) ?? null); },
        async rotateSession(id, oldHash, newHash, expiresAt) {
            const session = data.sessions.find(s => s.id === id);
            if (!session || session.tokenHash !== oldHash) return false;
            Object.assign(session, { previousHash: oldHash, tokenHash: newHash, rotatedAt: Date.now(), expiresAt });
            save();
            return true;
        },
        async deleteSession(id) { data.sessions = data.sessions.filter(s => s.id !== id); save(); },

        async createProject(name, ownerId) {
            if (data.projects.some(p => p.ownerId === ownerId && p.name === name)) throw conflict('You already have a project with that name');
            const project = { id: randomUUID(), name, ownerId, members: [{ userId: ownerId, role: 'owner' as const }], updatedAt: new Date().toISOString(), seq: 0 };
            data.projects.push(project);
            save();
            return publicProject(project);
        },
        async project(id) {
            const project = findProject(id);
            return project ? publicProject(project) : null;
        },
        async projectsFor(userId) {
            return data.projects.filter(p => p.members.some(m => m.userId === userId))
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(publicProject);
        },
        async setMember(projectId, userId, role) {
            const project = findProject(projectId);
            if (!project) return;
            project.members = [...project.members.filter(m => m.userId !== userId), { userId, role }];
            save();
        },
        async removeMember(projectId, userId) {
            const project = findProject(projectId);
            if (project) project.members = project.members.filter(m => m.userId !== userId);
            save();
        },
        async deleteProject(projectId) {
            data.projects = data.projects.filter(p => p.id !== projectId);
            data.messages = data.messages.filter(m => m.projectId !== projectId);
            data.files = data.files.filter(f => f.projectId !== projectId);
            save();
        },

        async addMessage(projectId, input) {
            const existing = data.messages.find(m => m.projectId === projectId && m.senderId === input.senderId && m.clientId === input.clientId);
            if (existing) return { message: copy(existing), duplicate: true };
            const project = findProject(projectId)!;
            const message: Message = { ...input, id: randomUUID(), projectId, seq: ++project.seq, createdAt: new Date().toISOString() };
            data.messages.push(message);
            touch(projectId);
            save();
            return { message: copy(message), duplicate: false };
        },
        async messages(projectId, { after, before, limit }) {
            const matching = data.messages.filter(m => m.projectId === projectId
                && (after === undefined || m.seq > after) && (before === undefined || m.seq < before));
            return copy(after === undefined ? matching.slice(-limit) : matching.slice(0, limit));
        },
        async message(projectId, id) { return copy(data.messages.find(m => m.projectId === projectId && m.id === id) ?? null); },
        async moveProposal(id, from, to) {
            const proposal = data.messages.find(m => m.id === id)?.proposal;
            if (!proposal || proposal.status !== from) return false;
            proposal.status = to;
            save();
            return true;
        },

        async files(projectId) {
            return data.files.filter(f => f.projectId === projectId)
                .map(({ path, content, version }) => ({ path, content, version }))
                .sort((a, b) => a.path.localeCompare(b.path));
        },
        async writeFile(projectId, path, content, baseVersion) {
            let stored = data.files.find(f => f.projectId === projectId && f.path === path);
            if ((stored?.version ?? 0) !== baseVersion) return null;
            if (!stored) data.files.push(stored = { projectId, path, content, version: 0 });
            Object.assign(stored, { content, version: baseVersion + 1 });
            touch(projectId);
            save();
            return { path, content, version: stored.version };
        },
        async deleteFile(projectId, path) {
            data.files = data.files.filter(f => !(f.projectId === projectId && f.path === path));
            save();
        },
        async close() {},
    };
}
