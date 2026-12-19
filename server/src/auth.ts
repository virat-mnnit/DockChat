import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { User } from '../../shared/contract.ts';
import { config } from './config.ts';
import { AppError } from './errors.ts';
import type { Limiter } from './limiter.ts';
import type { Store, UserRecord } from './store/types.ts';

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const REUSE_GRACE_MS = 10_000;
const COOKIE = 'dc_refresh';
const cookieOptions: CookieOptions = { httpOnly: true, sameSite: 'strict', secure: config.production, path: '/api/auth' };

async function hashPassword(password: string) {
    const salt = randomBytes(16);
    return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`;
}
async function verifyPassword(password: string, stored: string) {
    const [salt, hash] = stored.split(':');
    const actual = await derive(password, Buffer.from(salt!, 'hex'), 64);
    return timingSafeEqual(actual, Buffer.from(hash!, 'hex'));
}
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const publicUser = ({ id, email, name }: UserRecord): User => ({ id, email, name });

export interface Identity { userId: string; sessionId: string }

/** Verifies the access token and that its session still exists, so logout takes effect at once. */
export async function identify(store: Store, token: unknown): Promise<Identity> {
    try {
        const { payload } = await jwtVerify(String(token), config.jwtKey, { algorithms: ['HS256'] });
        if (await store.session(String(payload.sid))) return { userId: payload.sub!, sessionId: String(payload.sid) };
    } catch { /* invalid or expired token */ }
    throw new AppError(401, 'Please sign in again');
}

export const requireAuth = (store: Store): RequestHandler => async (req, res, next) => {
    res.locals.auth = await identify(store, req.headers.authorization?.replace(/^Bearer /, ''));
    next();
};

export function authRoutes(store: Store, limiter: Limiter) {
    const router = Router();
    const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email').max(100));
    const registerBody = z.object({ email, name: z.string().trim().min(1, 'Enter your name').max(40), password: z.string().min(8, 'Use at least 8 characters').max(128) });
    const loginBody = z.object({ email, password: z.string().min(1).max(128) });
    // Compared against when the email is unknown, so response time does not reveal which emails exist.
    const decoy = hashPassword(randomBytes(16).toString('hex'));

    const accessToken = (userId: string, sessionId: string) => new SignJWT({ sid: sessionId })
        .setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setIssuedAt().setExpirationTime('15m').sign(config.jwtKey);

    async function startSession(res: Response, user: UserRecord) {
        const secret = randomBytes(32).toString('base64url');
        const session = await store.createSession({ userId: user.id, tokenHash: sha256(secret), rotatedAt: Date.now(), expiresAt: Date.now() + SESSION_MS });
        res.cookie(COOKIE, `${session.id}.${secret}`, { ...cookieOptions, maxAge: SESSION_MS });
        return { user: publicUser(user), accessToken: await accessToken(user.id, session.id) };
    }

    const limit = (req: Request) => limiter.consume(`auth:${req.ip}`, 30, 60);
    // A custom header cannot be sent cross-site without CORS approval, which this server never gives.
    const sameOrigin: RequestHandler = (req, _res, next) => {
        if (req.headers['x-dockchat'] !== '1') throw new AppError(403, 'Missing request header');
        next();
    };
    const cookieParts = (req: Request) => String(req.cookies?.[COOKIE] ?? '').split('.') as [string, string?];

    router.post('/register', async (req, res) => {
        await limit(req);
        const body = registerBody.parse(req.body);
        const user = await store.createUser({ email: body.email, name: body.name, passwordHash: await hashPassword(body.password) });
        res.status(201).json(await startSession(res, user));
    });

    router.post('/login', async (req, res) => {
        await limit(req);
        const body = loginBody.parse(req.body);
        await limiter.consume(`login:${body.email}`, 10, 300);
        const user = await store.userByEmail(body.email);
        const valid = await verifyPassword(body.password, user?.passwordHash ?? await decoy);
        if (!user || !valid) throw new AppError(401, 'Wrong email or password');
        res.json(await startSession(res, user));
    });

    router.post('/refresh', sameOrigin, async (req, res) => {
        const [sessionId, secret] = cookieParts(req);
        const session = secret ? await store.session(sessionId) : null;
        const user = session && (await store.usersByIds([session.userId]))[0];
        if (!session || !user || !secret) throw new AppError(401, 'Not signed in');

        const hash = sha256(secret);
        if (hash === session.tokenHash) {
            const next = randomBytes(32).toString('base64url');
            if (await store.rotateSession(session.id, hash, sha256(next), Date.now() + SESSION_MS)) {
                res.cookie(COOKIE, `${session.id}.${next}`, { ...cookieOptions, maxAge: SESSION_MS });
            }
        } else if (!(hash === session.previousHash && Date.now() - session.rotatedAt < REUSE_GRACE_MS)) {
            // An old token was replayed: treat it as stolen and end the session.
            await store.deleteSession(session.id);
            throw new AppError(401, 'Not signed in');
        }
        res.json({ user: publicUser(user), accessToken: await accessToken(user.id, session.id) });
    });

    router.post('/logout', sameOrigin, async (req, res) => {
        const [sessionId, secret] = cookieParts(req);
        const session = secret ? await store.session(sessionId) : null;
        if (session && secret && sha256(secret) === session.tokenHash) await store.deleteSession(session.id);
        res.clearCookie(COOKIE, cookieOptions).status(204).end();
    });

    return router;
}
