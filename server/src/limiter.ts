import { Redis } from 'ioredis';
import { AppError } from './errors.ts';

export type Limiter = ReturnType<typeof createLimiter>;

/** Fixed-window rate limiter backed by Redis, or by process memory when no URL is given. */
export function createLimiter(redisUrl?: string) {
    const redis = redisUrl ? new Redis(redisUrl, { maxRetriesPerRequest: 1 }) : null;
    redis?.on('error', error => console.error('Redis:', error.message));
    const local = new Map<string, { count: number; resetAt: number }>();

    const countLocal = (key: string, windowMs: number) => {
        const now = Date.now();
        if (local.size > 10_000) for (const [k, v] of local) if (v.resetAt <= now) local.delete(k);
        let entry = local.get(key);
        if (!entry || entry.resetAt <= now) local.set(key, entry = { count: 0, resetAt: now + windowMs });
        return ++entry.count;
    };

    return {
        async consume(key: string, max: number, windowSeconds: number) {
            let count: number | undefined;
            if (redis) {
                try {
                    const results = await redis.multi().set(`rl:${key}`, 0, 'EX', windowSeconds, 'NX').incr(`rl:${key}`).exec();
                    count = Number(results![1]![1]);
                } catch { /* fall back to local counting below */ }
            }
            // Redis being down degrades to per-process limits instead of removing them.
            count ??= countLocal(key, windowSeconds * 1000);
            if (count > max) throw new AppError(429, 'Too many requests. Please wait a moment.');
        },
        close() { redis?.disconnect(); },
    };
}
