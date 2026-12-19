import type { User } from '../../../shared/contract.ts';

export interface AuthResult { user: User; accessToken: string }

export class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

let token: string | null = null; // kept in memory only, never in localStorage
let refreshing: Promise<AuthResult | null> | null = null;
let onSignedOut = () => {};

export const getToken = () => token;
export const setToken = (value: string | null) => { token = value; };
export const setSignedOutHandler = (handler: () => void) => { onSignedOut = handler; };

function send(path: string, method: string, body?: unknown) {
    return fetch(`/api${path}`, {
        method,
        headers: {
            'x-dockchat': '1',
            ...(body !== undefined && { 'content-type': 'application/json' }),
            ...(token && { authorization: `Bearer ${token}` }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request. */
export function refresh(): Promise<AuthResult | null> {
    refreshing ??= send('/auth/refresh', 'POST')
        .then(async res => {
            if (!res.ok) return null;
            const result: AuthResult = await res.json();
            token = result.accessToken;
            return result;
        })
        .catch(() => null)
        .finally(() => { refreshing = null; });
    return refreshing;
}

export async function api<T = void>(path: string, method = 'GET', body?: unknown): Promise<T> {
    let res = await send(path, method, body);
    if (res.status === 401 && !path.startsWith('/auth/')) {
        if (await refresh()) res = await send(path, method, body);
        else onSignedOut();
    }
    const data = res.status === 204 ? undefined : await res.json().catch(() => undefined);
    if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Could not reach the server');
    return data as T;
}
