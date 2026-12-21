import { expect, it, vi } from 'vitest';

process.env.NODE_ENV = 'test';
delete process.env.ICE_SERVERS;
process.env.TURN_CREDENTIALS_URL = 'https://example.metered.live/api/v1/turn/credentials?apiKey=k';
const { createIce } = await import('../src/ice.ts');

const turn = [{ urls: 'turn:global.relay.metered.ca:80', username: 'u', credential: 'c' }];
const stun = { urls: 'stun:stun.cloudflare.com:3478' };

it('adds TURN from the provider, caches it, and keeps the last good answer when the provider fails', async () => {
    const fetcher = vi.fn(async () => Response.json(turn));
    const ice = createIce(fetcher as unknown as typeof fetch);
    const [a, b] = await Promise.all([ice.servers(), ice.servers()]);
    expect(a).toEqual([stun, ...turn]);
    expect(b).toEqual(a);
    await ice.servers();
    expect(fetcher).toHaveBeenCalledTimes(1);

    vi.useFakeTimers({ now: Date.now() + 11 * 60_000 });
    fetcher.mockImplementation(async () => new Response('down', { status: 503 }));
    expect(await ice.servers()).toEqual([stun, ...turn]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
});

it('falls back to STUN only when the provider never answers properly', async () => {
    const ice = createIce((async () => Response.json([{ nope: 1 }])) as unknown as typeof fetch);
    expect(await ice.servers()).toEqual([stun]);
});
