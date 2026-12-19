import type { CallSignal } from '../../../shared/contract.ts';

export type LinkState = 'connecting' | 'connected' | 'failed';
export interface Remote { stream: MediaStream; state: LinkState }
type Kind = 'audio' | 'video';

interface Link {
    pc: RTCPeerConnection;
    stream: MediaStream;
    state: LinkState;
    senders: Partial<Record<Kind, RTCRtpSender>>;
    early: RTCIceCandidateInit[]; // candidates that arrived before the remote description
    work: Promise<void>; // signals are handled one at a time
}

/**
 * Direct WebRTC connections to everyone else in a call. The person who joins makes the offers, so two
 * sides never offer at once. Audio and video lines exist from the start, which lets the microphone,
 * camera and screen be swapped without negotiating again.
 */
export class Mesh {
    #links = new Map<string, Link>();
    #tracks: Record<Kind, MediaStreamTrack | null> = { audio: null, video: null };
    #iceServers: RTCIceServer[];
    #send: (to: string, data: CallSignal) => void;
    #onChange: (remotes: Record<string, Remote>) => void;

    constructor(iceServers: RTCIceServer[], send: (to: string, data: CallSignal) => void, onChange: (remotes: Record<string, Remote>) => void) {
        this.#iceServers = iceServers;
        this.#send = send;
        this.#onChange = onChange;
    }

    connect(id: string) {
        const link = this.#open(id, true);
        for (const kind of ['audio', 'video'] as const) {
            const transceiver = link.pc.addTransceiver(this.#tracks[kind] ?? kind, { direction: 'sendrecv' });
            link.senders[kind] = transceiver.sender;
            link.stream.addTrack(transceiver.receiver.track);
        }
        return this.#queue(link, () => this.#offer(id, link));
    }

    receive(from: string, data: CallSignal) {
        const link = this.#links.get(from) ?? this.#open(from, false);
        return this.#queue(link, async () => {
            if ('candidate' in data) {
                if (link.pc.remoteDescription) await link.pc.addIceCandidate(data.candidate);
                else link.early.push(data.candidate);
                return;
            }
            await link.pc.setRemoteDescription(data.description);
            if (data.description.type === 'offer') {
                if (!link.senders.audio) await this.#attach(link);
                await link.pc.setLocalDescription(await link.pc.createAnswer());
                this.#describe(from, link);
            }
            for (const candidate of link.early.splice(0)) await link.pc.addIceCandidate(candidate);
        });
    }

    async setTrack(kind: Kind, track: MediaStreamTrack | null) {
        if (this.#tracks[kind] === track) return;
        this.#tracks[kind] = track;
        await Promise.all([...this.#links.values()].map(link => link.senders[kind]?.replaceTrack(track)));
    }

    /** Drops connections to people who left. */
    keepOnly(ids: string[]) {
        for (const [id, link] of this.#links) {
            if (ids.includes(id)) continue;
            this.#links.delete(id);
            link.pc.close();
        }
        this.#changed();
    }

    close() {
        this.keepOnly([]);
    }

    #open(id: string, initiator: boolean) {
        this.#links.get(id)?.pc.close();
        const pc = new RTCPeerConnection({ iceServers: this.#iceServers });
        const link: Link = { pc, stream: new MediaStream(), state: 'connecting', senders: {}, early: [], work: Promise.resolve() };
        this.#links.set(id, link);
        pc.onicecandidate = ({ candidate }) => { if (candidate) this.#send(id, { candidate: candidate.toJSON() }); };
        pc.onconnectionstatechange = () => {
            const state = pc.connectionState;
            link.state = state === 'connected' || state === 'failed' ? state : 'connecting';
            this.#changed();
            // For example after a network change: look for a new route.
            if (state === 'failed' && initiator) void this.#queue(link, () => this.#offer(id, link, true));
        };
        this.#changed();
        return link;
    }

    async #attach(link: Link) {
        for (const transceiver of link.pc.getTransceivers()) {
            const kind = transceiver.receiver.track.kind as Kind;
            transceiver.direction = 'sendrecv';
            link.senders[kind] = transceiver.sender;
            link.stream.addTrack(transceiver.receiver.track);
            await transceiver.sender.replaceTrack(this.#tracks[kind]);
        }
    }

    async #offer(id: string, link: Link, iceRestart = false) {
        await link.pc.setLocalDescription(await link.pc.createOffer({ iceRestart }));
        this.#describe(id, link);
    }

    #describe(id: string, link: Link) {
        const { type, sdp } = link.pc.localDescription!;
        if (type === 'offer' || type === 'answer') this.#send(id, { description: { type, sdp } });
    }

    #queue(link: Link, task: () => Promise<void>) {
        link.work = link.work.then(async () => {
            if (link.pc.signalingState !== 'closed') await task();
        }).catch(error => { if (link.pc.signalingState !== 'closed') console.warn('Call connection:', error); });
        return link.work;
    }

    #changed() {
        this.#onChange(Object.fromEntries([...this.#links].map(([id, { stream, state }]) => [id, { stream, state }])));
    }
}
