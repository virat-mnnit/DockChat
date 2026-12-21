import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';
import type { Message, ProjectFile } from '../../../shared/contract.ts';
import { conflict } from '../errors.ts';
import type { ProjectRecord, Session, Store, UserRecord } from './types.ts';

const options = { versionKey: false as const };
const id = { type: String, default: () => randomUUID() };
const duplicateKey = (error: unknown) => (error as { code?: number }).code === 11000;

/** Turns a stored document into an API record: _id becomes id, internal fields are dropped. */
function record<T>(doc: any, hidden: string[] = []): T {
    const { _id, ...rest } = doc;
    for (const key of hidden) delete rest[key];
    return { id: _id, ...rest } as T;
}

export async function mongoStore(uri: string): Promise<Store> {
    const db = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 8000 }).asPromise();

    const userSchema = new Schema({ _id: id, email: { type: String, required: true, unique: true }, name: String, passwordHash: String, google: String, github: String }, options);
    for (const provider of ['google', 'github']) {
        userSchema.index({ [provider]: 1 }, { unique: true, partialFilterExpression: { [provider]: { $type: 'string' } } });
    }
    const Users = db.model('User', userSchema);
    const Sessions = db.model('Session', new Schema({ _id: id, userId: String, tokenHash: String, previousHash: String, rotatedAt: Number, expiresAt: Number, purgeAt: { type: Date, expires: 0 } }, options));

    const projectSchema = new Schema({ _id: id, name: String, ownerId: String, members: [{ _id: false, userId: String, role: String }], updatedAt: String, seq: { type: Number, default: 0 } }, options);
    projectSchema.index({ 'members.userId': 1, updatedAt: -1 });
    projectSchema.index({ ownerId: 1, name: 1 }, { unique: true });
    const Projects = db.model('Project', projectSchema);

    const messageSchema = new Schema({ _id: id, projectId: String, seq: Number, kind: String, senderId: String, senderName: String, clientId: String, text: String, proposal: Schema.Types.Mixed, createdAt: String }, options);
    messageSchema.index({ projectId: 1, seq: 1 }, { unique: true });
    messageSchema.index({ projectId: 1, senderId: 1, clientId: 1 }, { unique: true });
    const Messages = db.model('Message', messageSchema);

    const fileSchema = new Schema({ projectId: String, path: String, content: String, version: Number }, options);
    fileSchema.index({ projectId: 1, path: 1 }, { unique: true });
    const Files = db.model('File', fileSchema);

    await Promise.all([Users, Sessions, Projects, Messages, Files].map(model => model.init()));

    const user = (doc: any) => record<UserRecord>(doc);
    const session = (doc: any) => record<Session>(doc, ['purgeAt']);
    const project = (doc: any) => record<ProjectRecord>(doc, ['seq']);
    const message = (doc: any) => record<Message>(doc);
    const touch = (projectId: string) => Projects.updateOne({ _id: projectId }, { updatedAt: new Date().toISOString() });

    return {
        async createUser(input) {
            try {
                return user((await Users.create(input)).toObject());
            } catch (error) {
                if (duplicateKey(error)) throw conflict('That email is already registered');
                throw error;
            }
        },
        async userByEmail(email) {
            const doc = await Users.findOne({ email }).lean();
            return doc ? user(doc) : null;
        },
        async userByProvider(provider, providerId) {
            const doc = await Users.findOne({ [provider]: providerId }).lean();
            return doc ? user(doc) : null;
        },
        async usersByIds(ids) { return (await Users.find({ _id: { $in: ids } }).lean()).map(user); },

        async createSession(input) {
            return session((await Sessions.create({ ...input, purgeAt: new Date(input.expiresAt) })).toObject());
        },
        async session(sessionId) {
            const doc = await Sessions.findOne({ _id: sessionId, expiresAt: { $gt: Date.now() } }).lean();
            return doc ? session(doc) : null;
        },
        async rotateSession(sessionId, oldHash, newHash, expiresAt) {
            const result = await Sessions.updateOne({ _id: sessionId, tokenHash: oldHash },
                { tokenHash: newHash, previousHash: oldHash, rotatedAt: Date.now(), expiresAt, purgeAt: new Date(expiresAt) });
            return result.modifiedCount === 1;
        },
        async deleteSession(sessionId) { await Sessions.deleteOne({ _id: sessionId }); },

        async createProject(name, ownerId) {
            try {
                const doc = await Projects.create({ name, ownerId, members: [{ userId: ownerId, role: 'owner' }], updatedAt: new Date().toISOString() });
                return project(doc.toObject());
            } catch (error) {
                if (duplicateKey(error)) throw conflict('You already have a project with that name');
                throw error;
            }
        },
        async project(projectId) {
            const doc = await Projects.findById(projectId).lean();
            return doc ? project(doc) : null;
        },
        async projectsFor(userId) {
            return (await Projects.find({ 'members.userId': userId }).sort({ updatedAt: -1 }).limit(100).lean()).map(project);
        },
        async setMember(projectId, userId, role) {
            const updated = await Projects.updateOne({ _id: projectId, 'members.userId': userId }, { $set: { 'members.$.role': role } });
            if (!updated.matchedCount) {
                await Projects.updateOne({ _id: projectId, 'members.userId': { $ne: userId } }, { $push: { members: { userId, role } } });
            }
        },
        async removeMember(projectId, userId) { await Projects.updateOne({ _id: projectId }, { $pull: { members: { userId } } }); },
        async deleteProject(projectId) {
            await Projects.deleteOne({ _id: projectId });
            await Promise.all([Messages.deleteMany({ projectId }), Files.deleteMany({ projectId })]);
        },

        async addMessage(projectId, input) {
            const key = { projectId, senderId: input.senderId, clientId: input.clientId };
            const existing = await Messages.findOne(key).lean();
            if (existing) return { message: message(existing), duplicate: true };
            const counter = await Projects.findOneAndUpdate({ _id: projectId },
                { $inc: { seq: 1 }, $set: { updatedAt: new Date().toISOString() } }, { returnDocument: 'after' }).lean();
            try {
                const doc = await Messages.create({ ...input, projectId, seq: counter!.seq, createdAt: new Date().toISOString() });
                return { message: message(doc.toObject()), duplicate: false };
            } catch (error) {
                // A concurrent retry of the same message won the race.
                if (!duplicateKey(error)) throw error;
                return { message: message(await Messages.findOne(key).lean()), duplicate: true };
            }
        },
        async messages(projectId, { after, before, limit }) {
            const seq = { ...(after !== undefined && { $gt: after }), ...(before !== undefined && { $lt: before }) };
            const docs = await Messages.find({ projectId, ...(Object.keys(seq).length > 0 && { seq }) })
                .sort({ seq: after === undefined ? -1 : 1 }).limit(limit).lean();
            if (after === undefined) docs.reverse();
            return docs.map(message);
        },
        async message(projectId, messageId) {
            const doc = await Messages.findOne({ _id: messageId, projectId }).lean();
            return doc ? message(doc) : null;
        },
        async moveProposal(messageId, from, to) {
            const result = await Messages.updateOne({ _id: messageId, 'proposal.status': from }, { $set: { 'proposal.status': to } });
            return result.modifiedCount === 1;
        },

        async files(projectId) {
            const docs = await Files.find({ projectId }).sort({ path: 1 }).lean();
            return docs.map(d => ({ path: d.path!, content: d.content ?? '', version: d.version! }));
        },
        async writeFile(projectId, path, content, baseVersion): Promise<ProjectFile | null> {
            try {
                if (baseVersion === 0) await Files.create({ projectId, path, content, version: 1 });
                else {
                    const result = await Files.updateOne({ projectId, path, version: baseVersion }, { content, version: baseVersion + 1 });
                    if (!result.modifiedCount) return null;
                }
            } catch (error) {
                if (duplicateKey(error)) return null;
                throw error;
            }
            await touch(projectId);
            return { path, content, version: baseVersion + 1 };
        },
        async deleteFile(projectId, path) { await Files.deleteOne({ projectId, path }); },
        async close() { await db.close(); },
    };
}
