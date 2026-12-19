// In-memory stand-in for ioredis, covering only what the app calls. Data is lost on restart.
export default class MemoryRedis {
    #data = new Map<string, { value: string; expiresAt: number }>();

    on(event: string, handler: () => void) {
        if (event === 'connect') queueMicrotask(handler);
        return this;
    }

    async get(key: string) {
        const entry = this.#data.get(key);
        if (!entry || entry.expiresAt < Date.now()) return null;
        return entry.value;
    }

    async set(key: string, value: string, mode?: string, ttlSeconds?: number) {
        const expiresAt = mode === 'EX' && ttlSeconds ? Date.now() + ttlSeconds * 1000 : Infinity;
        this.#data.set(key, { value, expiresAt });
        return 'OK';
    }
}
