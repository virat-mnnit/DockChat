import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const blank = (value: unknown) => (value === '' ? undefined : value);
const optional = z.preprocess(blank, z.string().optional());

export const iceServers = z.array(z.object({ urls: z.union([z.string(), z.array(z.string())]), username: z.string().optional(), credential: z.string().optional() }));

const env = z.object({
    NODE_ENV: z.preprocess(blank, z.enum(['development', 'production', 'test']).default('development')),
    PORT: z.preprocess(blank, z.coerce.number().int().default(4000)),
    HOST: z.preprocess(blank, z.string().default('127.0.0.1')),
    // Proxies in front of the server. Wrong values let visitors share or fake the address used for rate limits.
    TRUST_PROXY: z.preprocess(blank, z.coerce.number().int().min(0).default(0)),
    MONGODB_URI: optional,
    REDIS_URL: optional,
    GEMINI_API_KEY: optional,
    // Where people open the app. Sign-in providers send them back here.
    PUBLIC_URL: z.preprocess(blank, z.url().default('http://localhost:5173')).transform(url => url.replace(/\/+$/, '')),
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    GITHUB_CLIENT_ID: optional,
    GITHUB_CLIENT_SECRET: optional,
    GEMINI_MODEL: z.preprocess(blank, z.string().default('gemini-3.6-flash')),
    GEMINI_FALLBACK_MODEL: z.preprocess(blank, z.string().default('gemini-3.5-flash-lite')),
    JWT_SECRET: z.preprocess(blank, z.string().min(32).optional()),
    ICE_SERVERS: z.preprocess(blank, z.string().default('[]')).transform((value, ctx) => {
        try {
            return iceServers.parse(JSON.parse(value));
        } catch {
            ctx.addIssue({ code: 'custom', message: 'ICE_SERVERS must be a JSON list such as [{"urls":"stun:host:3478"}]' });
            return z.NEVER;
        }
    }),
    // Returns a JSON list of TURN servers with logins, e.g. Metered's https://APP.metered.live/api/v1/turn/credentials?apiKey=KEY
    TURN_CREDENTIALS_URL: z.preprocess(blank, z.url().optional()),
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
