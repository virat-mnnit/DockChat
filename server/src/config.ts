import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const blank = (value: unknown) => (value === '' ? undefined : value);
const optional = z.preprocess(blank, z.string().optional());

const env = z.object({
    NODE_ENV: z.preprocess(blank, z.enum(['development', 'production', 'test']).default('development')),
    PORT: z.preprocess(blank, z.coerce.number().int().default(4000)),
    HOST: z.preprocess(blank, z.string().default('127.0.0.1')),
    MONGODB_URI: optional,
    REDIS_URL: optional,
    GEMINI_API_KEY: optional,
    GEMINI_MODEL: z.preprocess(blank, z.string().default('gemini-3.6-flash')),
    GEMINI_FALLBACK_MODEL: z.preprocess(blank, z.string().default('gemini-3.5-flash-lite')),
    JWT_SECRET: z.preprocess(blank, z.string().min(32).optional()),
    DATA_FILE: z.string().optional(),
}).parse(process.env);

if (env.NODE_ENV === 'production' && !env.JWT_SECRET) throw new Error('JWT_SECRET is required in production');

export const config = {
    ...env,
    production: env.NODE_ENV === 'production',
    // Without a configured secret, access tokens stop working on restart; refresh sessions recover them.
    jwtKey: new TextEncoder().encode(env.JWT_SECRET ?? randomBytes(32).toString('hex')),
    // An empty DATA_FILE disables persistence (used by tests).
    dataFile: env.DATA_FILE ?? fileURLToPath(new URL('../.data/store.json', import.meta.url)),
};
