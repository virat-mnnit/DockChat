import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { Button, Field, Logo } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';

interface Provider { id: 'google' | 'github'; label: string }

// Brand marks, drawn inline because the icon set has no brand logos.
const marks = {
    google: (
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
            <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.8Z" />
            <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3a7.2 7.2 0 0 1-10.7-3.8h-4v3.1A12 12 0 0 0 12 24Z" />
            <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
            <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1A7.2 7.2 0 0 1 12 4.8Z" />
        </svg>
    ),
    github: (
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden fill="currentColor">
            <path d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.4-4-1.4-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.1 5 18.1 5.3 18.1 5.3c.7 1.7.3 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .3" />
        </svg>
    ),
};

function ProviderButtons({ register }: { register: boolean }) {
    const [providers, setProviders] = useState<Provider[]>([]);
    useEffect(() => { api<Provider[]>('/auth/providers').then(setProviders).catch(() => {}); }, []);
    if (!providers.length) return null;
    return (
        <>
            <div className="mt-5 space-y-2">
                {/* A full page visit, because the provider shows its own sign-in page. */}
                {providers.map(p => (
                    <a key={p.id} href={`/api/auth/oauth/${p.id}`}
                        className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-line text-sm font-medium hover:bg-raised">
                        {marks[p.id]} {register ? 'Sign up' : 'Continue'} with {p.label}
                    </a>
                ))}
            </div>
            <p className="mt-5 flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or with email</p>
        </>
    );
}

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
    const { user, signIn } = useAuth();
    const from: string = useLocation().state?.from ?? '/projects';
    const [params, setParams] = useSearchParams();
    const [error, setError] = useState(params.get('error') ?? '');
    const [busy, setBusy] = useState(false);
    const [show, setShow] = useState(false);
    const register = mode === 'register';

    if (user) return <Navigate to={from} replace />;

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setError('');
        setParams({}, { replace: true });
        setBusy(true);
        try {
            await signIn(mode, Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>);
        } catch (e) {
            setError((e as Error).message);
            setBusy(false);
        }
    }

    return (
        <main className="flex min-h-full items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6">
                <Logo />
                <h1 className="mt-6 text-2xl font-semibold">{register ? 'Create your account' : 'Welcome back'}</h1>
                <ProviderButtons register={register} />
                <form key={mode} onSubmit={submit} className="mt-5 space-y-4">
                    {register && <Field label="Name" name="name" autoComplete="name" required maxLength={40} />}
                    <Field label="Email" name="email" type="email" autoComplete="email" required />
                    <Field label="Password" name="password" type={show ? 'text' : 'password'} required
                        minLength={register ? 8 : 1} autoComplete={register ? 'new-password' : 'current-password'}
                        hint={register ? 'At least 8 characters' : undefined} />
                    <label className="flex items-center gap-2 text-sm text-muted">
                        <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} /> Show password
                    </label>
                    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
                    <Button type="submit" disabled={busy} className="min-h-10 w-full">
                        {busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}
                    </Button>
                </form>
                <p className="mt-4 text-sm text-muted">
                    {register ? 'Already have an account? ' : 'New here? '}
                    <Link className="text-accent underline" to={register ? '/login' : '/register'} onClick={() => setError('')}>
                        {register ? 'Sign in' : 'Create an account'}
                    </Link>
                </p>
            </div>
        </main>
    );
}
