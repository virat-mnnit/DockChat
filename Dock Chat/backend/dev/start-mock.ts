// Runs the real server with in-memory database, in-memory Redis and mock AI. No external services.
import './node26-shim.ts'; // must stay first
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { useMemoryDatabase } from './db.memory.ts';

process.env.AI_PROVIDER = 'mock';
process.env.JWT_SECRET ||= randomBytes(32).toString('hex');
process.env.GOOGLE_AI_KEY = '';

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === 'ioredis') {
            return { url: new URL('./redis.memory.ts', import.meta.url).href, shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
});

useMemoryDatabase();
await import('../server.js');
