// Types shared by the server and the web app.
export type Role = 'owner' | 'editor' | 'viewer';
export interface User { id: string; email: string; name: string }
export interface Member extends User { role: Role }
export interface ProjectSummary { id: string; name: string; role: Role; memberCount: number; updatedAt: string }
export interface ProjectDetail { id: string; name: string; role: Role; members: Member[] }
export interface ProjectFile { path: string; content: string; version: number }
export interface ProposedFile { path: string; content: string; baseVersion: number; deleted?: boolean }
export interface Proposal { files: ProposedFile[]; status: 'pending' | 'applied' | 'discarded' }
export interface Message {
    id: string;
    projectId: string;
    seq: number;
    kind: 'user' | 'ai';
    senderId: string;
    senderName: string;
    clientId: string;
    text: string;
    proposal?: Proposal;
    createdAt: string;
}
export interface AiStep { title: string; status: 'todo' | 'doing' | 'done' }
export interface CallState { mic: boolean; cam: boolean; screen: boolean }
/** One browser in a call. The id is its socket id, so a person can join from two windows. */
export interface CallPeer extends CallState { id: string; userId: string; name: string }
export type CallSignal =
    | { description: { type: 'offer' | 'answer'; sdp: string } }
    | { candidate: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null } };
export type Ack<T> = (reply: { ok: true; data: T } | { ok: false; error: string }) => void;
