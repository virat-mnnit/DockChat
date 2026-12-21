import { config, iceServers } from './config.ts';

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

/** Free public STUN, used when ICE_SERVERS is not set. It finds direct routes but cannot relay. */
const defaultStun: IceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
const cacheFor = 10 * 60_000;

/**
 * The servers browsers use to connect calls. TURN details come from TURN_CREDENTIALS_URL (such as
 * Metered's credentials API), so the provider key stays on the server and only people joining a call
 * see the relay login. If the provider is down, calls still get STUN.
 */
export function createIce(fetcher: typeof fetch = fetch) {
    const base = config.ICE_SERVERS.length ? config.ICE_SERVERS : defaultStun;
    let cached: { servers: IceServer[]; until: number } | undefined;
    let pending: Promise<IceServer[]> | undefined;

    async function load(): Promise<IceServer[]> {
        try {
            const res = await fetcher(config.TURN_CREDENTIALS_URL!, { signal: AbortSignal.timeout(5000) });
            if (!res.ok) throw new Error(`status ${res.status}`);
            const servers = iceServers.parse(await res.json());
            cached = { servers, until: Date.now() + cacheFor };
            return servers;
        } catch (error) {
            console.warn('TURN credentials unavailable:', (error as Error).message);
            // Keep using the last good answer rather than dropping to STUN only.
            return cached?.servers ?? [];
        } finally {
            pending = undefined;
        }
    }

    return {
        async servers(): Promise<IceServer[]> {
            if (!config.TURN_CREDENTIALS_URL) return base;
            const turn = cached && cached.until > Date.now() ? cached.servers : await (pending ??= load());
            return [...base, ...turn];
        },
    };
}
