import { createHash, randomBytes } from 'node:crypto';
import { config } from './config.ts';

export const providerNames = ['google', 'github'] as const;
export type ProviderName = (typeof providerNames)[number];
export interface Identity { id: string; email: string; name: string }

class ProviderError extends Error {}

async function getJson(url: string, init: RequestInit = {}) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new ProviderError(`${new URL(url).host} answered ${res.status}`);
    return res.json();
}
const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': 'DockChat' } });

const providers = {
    google: {
        label: 'Google',
        authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
        scope: 'openid email profile',
        extra: { prompt: 'select_account' },
        clientId: config.GOOGLE_CLIENT_ID,
        secret: config.GOOGLE_CLIENT_SECRET,
        async identity(token: string): Promise<Identity> {
            const profile = await getJson('https://openidconnect.googleapis.com/v1/userinfo', bearer(token));
            if (!profile.email || profile.email_verified !== true) throw new ProviderError('Google has not verified this email');
            return { id: String(profile.sub), email: profile.email, name: profile.name || profile.email.split('@')[0] };
        },
    },
    github: {
        label: 'GitHub',
        authorize: 'https://github.com/login/oauth/authorize',
        token: 'https://github.com/login/oauth/access_token',
        scope: 'read:user user:email',
        extra: { allow_signup: 'true' },
        clientId: config.GITHUB_CLIENT_ID,
        secret: config.GITHUB_CLIENT_SECRET,
        async identity(token: string): Promise<Identity> {
            const [user, emails] = await Promise.all([
                getJson('https://api.github.com/user', bearer(token)),
                getJson('https://api.github.com/user/emails', bearer(token)),
            ]);
            // The profile email can be hidden or unverified; only a verified primary email identifies the person.
            const email = (emails as { email: string; primary: boolean; verified: boolean }[]).find(e => e.primary && e.verified)?.email;
            if (!email) throw new ProviderError('GitHub has no verified primary email for this account');
            return { id: String(user.id), email, name: user.name || user.login };
        },
    },
};

/** Providers with keys set. The sign-in page shows buttons only for these. */
export const enabledProviders = () => providerNames.filter(name => providers[name].clientId && providers[name].secret)
    .map(name => ({ id: name, label: providers[name].label }));
export const providerLabel = (name: ProviderName) => providers[name].label;
export const isEnabled = (name: ProviderName) => enabledProviders().some(p => p.id === name);

const callbackUrl = (name: ProviderName) => `${config.PUBLIC_URL}/api/auth/oauth/${name}/callback`;
const base64url = (bytes: Buffer) => bytes.toString('base64url');

/** Builds the provider's sign-in address. state stops forged callbacks; the PKCE verifier stops stolen codes being used. */
export function startSignIn(name: ProviderName) {
    const provider = providers[name];
    const state = base64url(randomBytes(24));
    const verifier = base64url(randomBytes(32));
    const url = new URL(provider.authorize);
    url.search = new URLSearchParams({
        client_id: provider.clientId!, redirect_uri: callbackUrl(name), response_type: 'code', scope: provider.scope, state,
        code_challenge: base64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', ...provider.extra,
    }).toString();
    return { url: url.toString(), state, verifier };
}

/** Exchanges the code for an access token, then reads the person's verified email. */
export async function finishSignIn(name: ProviderName, code: string, verifier: string): Promise<Identity> {
    const provider = providers[name];
    const tokens = await getJson(provider.token, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: provider.clientId!, client_secret: provider.secret!, code, code_verifier: verifier,
            redirect_uri: callbackUrl(name), grant_type: 'authorization_code',
        }),
    });
    if (!tokens.access_token) throw new ProviderError(tokens.error_description ?? tokens.error ?? 'No access token');
    const identity = await provider.identity(tokens.access_token);
    return { ...identity, email: identity.email.trim().toLowerCase(), name: identity.name.trim().slice(0, 40) || 'New user' };
}
