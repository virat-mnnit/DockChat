import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { Button, Field, Logo } from '../components/ui.tsx';
import { useAuth } from '../lib/auth.tsx';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
    const { user, signIn } = useAuth();
    const from: string = useLocation().state?.from ?? '/projects';
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [show, setShow] = useState(false);
    const register = mode === 'register';

    if (user) return <Navigate to={from} replace />;

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setError('');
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
