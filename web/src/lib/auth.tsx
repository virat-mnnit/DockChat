import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { User } from '../../../shared/contract.ts';
import { api, refresh, setSignedOutHandler, setToken, type AuthResult } from './api.ts';

interface Auth {
    user: User | null;
    loading: boolean;
    signIn(mode: 'login' | 'register', body: Record<string, string>): Promise<void>;
    signOut(): Promise<void>;
}

const Context = createContext<Auth | null>(null);
export const useAuth = () => useContext(Context)!;

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);

    // Restore the session after a page reload.
    useEffect(() => {
        setSignedOutHandler(() => setUser(null));
        void refresh().then(result => {
            setUser(result?.user ?? null);
            setLoading(false);
        });
    }, []);

    const value: Auth = {
        user,
        loading,
        async signIn(mode, body) {
            const result = await api<AuthResult>(`/auth/${mode}`, 'POST', body);
            setToken(result.accessToken);
            setUser(result.user);
        },
        async signOut() {
            await api('/auth/logout', 'POST').catch(() => {});
            setToken(null);
            setUser(null);
        },
    };
    return <Context.Provider value={value}>{children}</Context.Provider>;
}
