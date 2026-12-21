import type { Message, Proposal, ProjectFile, Role, User } from '../../../shared/contract.ts';

/** passwordHash is empty for people who only sign in with Google or GitHub. */
export interface UserRecord extends User { passwordHash: string; google?: string; github?: string }
export interface Session {
    id: string;
    userId: string;
    tokenHash: string;
    previousHash?: string;
    rotatedAt: number;
    expiresAt: number;
}
export interface ProjectRecord {
    id: string;
    name: string;
    ownerId: string;
    members: { userId: string; role: Role }[];
    updatedAt: string;
}
export type NewMessage = Pick<Message, 'kind' | 'senderId' | 'senderName' | 'clientId' | 'text' | 'proposal'>;

export interface Store {
    createUser(input: Omit<UserRecord, 'id'>): Promise<UserRecord>;
    userByEmail(email: string): Promise<UserRecord | null>;
    userByProvider(provider: 'google' | 'github', providerId: string): Promise<UserRecord | null>;
    usersByIds(ids: string[]): Promise<UserRecord[]>;

    createSession(input: Omit<Session, 'id'>): Promise<Session>;
    session(id: string): Promise<Session | null>;
    /** Replaces the token only if it still equals oldHash. */
    rotateSession(id: string, oldHash: string, newHash: string, expiresAt: number): Promise<boolean>;
    deleteSession(id: string): Promise<void>;

    createProject(name: string, ownerId: string): Promise<ProjectRecord>;
    project(id: string): Promise<ProjectRecord | null>;
    projectsFor(userId: string): Promise<ProjectRecord[]>;
    setMember(projectId: string, userId: string, role: Role): Promise<void>;
    removeMember(projectId: string, userId: string): Promise<void>;
    deleteProject(projectId: string): Promise<void>;

    /** Idempotent on (projectId, senderId, clientId). Assigns the next sequence number. */
    addMessage(projectId: string, input: NewMessage): Promise<{ message: Message; duplicate: boolean }>;
    messages(projectId: string, page: { after?: number; before?: number; limit: number }): Promise<Message[]>;
    message(projectId: string, id: string): Promise<Message | null>;
    /** Changes the status only from the expected one, so a proposal cannot be applied twice. */
    moveProposal(id: string, from: Proposal['status'], to: Proposal['status']): Promise<boolean>;

    files(projectId: string): Promise<ProjectFile[]>;
    /** baseVersion 0 creates a file. Returns null if the stored version differs. */
    writeFile(projectId: string, path: string, content: string, baseVersion: number): Promise<ProjectFile | null>;
    deleteFile(projectId: string, path: string): Promise<void>;

    close(): Promise<void>;
}
