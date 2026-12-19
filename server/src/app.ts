import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { createProvider, type AiProvider } from './ai.ts';
import { authRoutes, requireAuth } from './auth.ts';
import { config } from './config.ts';
import { AppError } from './errors.ts';
import { createLimiter } from './limiter.ts';
import { projectRoutes } from './projects.ts';
import { createRealtime } from './realtime.ts';
import { memoryStore } from './store/memory.ts';
import { mongoStore } from './store/mongo.ts';

export async function createApp(overrides: { ai?: AiProvider } = {}) {
    const store = config.MONGODB_URI ? await mongoStore(config.MONGODB_URI) : memoryStore(config.dataFile);
    const limiter = createLimiter(config.REDIS_URL);
    const realtime = createRealtime(store, limiter, overrides.ai ?? createProvider());

    const app = express();
    app.set('trust proxy', config.TRUST_PROXY);
    app.use(helmet({
        crossOriginEmbedderPolicy: { policy: 'credentialless' }, // isolation for WebContainers; previews may load CDN assets
        strictTransportSecurity: config.production,
        contentSecurityPolicy: {
            directives: {
                'script-src': ["'self'"],
                'style-src': ["'self'", "'unsafe-inline'"],
                'font-src': ["'self'", 'data:'],
                'connect-src': ["'self'", 'https:', 'wss:'],
                'frame-src': ["'self'", 'https:'],
                'worker-src': ["'self'", 'blob:'],
                'upgrade-insecure-requests': config.production ? [] : null,
            },
        },
    }));
    app.use(express.json({ limit: '256kb' }));
    app.use(cookieParser());

    app.use((req, res, next) => {
        const requestId = randomUUID();
        const started = Date.now();
        res.setHeader('x-request-id', requestId);
        res.on('finish', () => {
            if (config.NODE_ENV !== 'test' && req.originalUrl.startsWith('/api')) {
                console.log(JSON.stringify({ requestId, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Date.now() - started }));
            }
        });
        next();
    });

    app.get('/api/health', (_req, res) => {
        res.json({ ok: true, store: config.MONGODB_URI ? 'mongodb' : 'file', redis: !!config.REDIS_URL, ai: config.GEMINI_API_KEY ? 'gemini' : 'mock' });
    });
    app.use('/api/auth', authRoutes(store, limiter));
    app.use('/api/projects', requireAuth(store), projectRoutes(store, realtime.notify));
    app.use('/api', () => { throw new AppError(404, 'Not found'); });

    // Production: serve the built web app from the same origin.
    const dist = fileURLToPath(new URL('../../web/dist', import.meta.url));
    if (existsSync(dist)) {
        app.use(express.static(dist));
        app.use((req, res, next) => (req.method === 'GET' ? res.sendFile('index.html', { root: dist }) : next()));
    }

    const onError: ErrorRequestHandler = (error, _req, res, _next) => {
        if (error instanceof z.ZodError) return void res.status(400).json({ error: error.issues[0]?.message ?? 'Invalid request' });
        const status: number = error.status ?? 500;
        if (status >= 500) console.error(error);
        res.status(status).json({ error: status >= 500 ? 'Something went wrong' : error instanceof AppError ? error.message : 'Invalid request' });
    };
    app.use(onError);

    const server = createServer(app);
    realtime.attach(server);

    return {
        server,
        async close() {
            await realtime.close();
            limiter.close();
            await store.close();
        },
    };
}
