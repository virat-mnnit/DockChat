import { LogOut, Moon, Sun, X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth.tsx';

const variants = {
    primary: 'bg-accent text-white hover:brightness-110',
    ghost: 'text-muted hover:bg-raised hover:text-fg',
    outline: 'border border-line text-fg hover:bg-raised',
    ok: 'bg-ok text-slate-950 hover:brightness-110',
    danger: 'text-danger hover:bg-raised',
};

export function Button({ variant = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants }) {
    return <button type="button" {...props} className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition disabled:opacity-50 ${variants[variant]} ${className}`} />;
}

export const inputClass = 'min-h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm placeholder:text-muted/70';

export function Field({ label, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
    return (
        <label className="block space-y-1.5">
            <span className="text-sm font-medium">{label}</span>
            <input {...props} className={inputClass} />
            {hint && <span className="block text-xs text-muted">{hint}</span>}
        </label>
    );
}

export function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose(): void; children: ReactNode }) {
    const ref = useRef<HTMLDialogElement>(null);
    // The native dialog traps focus, closes on Escape and restores focus.
    useEffect(() => {
        if (open) ref.current?.showModal();
        else ref.current?.close();
    }, [open]);
    return (
        <dialog ref={ref} onClose={onClose} aria-label={title} className="w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-5">
            <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-semibold">{title}</h2>
                <Button variant="ghost" onClick={onClose} aria-label="Close"><X size={18} /></Button>
            </div>
            {open && children}
        </dialog>
    );
}

export const Skeleton = ({ className = '' }) => <div aria-hidden className={`animate-pulse rounded-lg bg-raised ${className}`} />;

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
    return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <div className="rounded-xl bg-raised p-3 text-muted">{icon}</div>
            <p className="font-medium">{title}</p>
            <div className="max-w-xs text-sm text-muted">{children}</div>
        </div>
    );
}

type Toast = (message: string, tone?: 'error' | 'info') => void;
const ToastContext = createContext<Toast>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
    const [toasts, setToasts] = useState<{ id: number; message: string; tone: string }[]>([]);
    const [push] = useState<Toast>(() => (message: string, tone: 'error' | 'info' = 'error') => {
        const id = Math.random();
        setToasts(list => [...list.slice(-2), { id, message, tone }]);
        setTimeout(() => setToasts(list => list.filter(t => t.id !== id)), 5000);
    });
    return (
        <ToastContext.Provider value={push}>
            {children}
            <div role="status" className="pointer-events-none fixed right-4 bottom-4 z-50 space-y-2">
                {toasts.map(t => (
                    <div key={t.id} className={`max-w-sm rounded-lg border bg-surface px-4 py-3 text-sm shadow-xl ${t.tone === 'error' ? 'border-danger' : 'border-line'}`}>{t.message}</div>
                ))}
            </div>
        </ToastContext.Provider>
    );
}

export const Logo = () => (
    <Link to="/" className="flex items-center gap-2 font-semibold">
        <span aria-hidden className="grid size-7 place-items-center rounded-lg bg-accent font-mono text-sm text-white">D</span>
        DockChat
    </Link>
);

const watchTheme = (onChange: () => void) => {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
};
export const useTheme = () => useSyncExternalStore(watchTheme, () => (document.documentElement.dataset.theme === 'light' ? 'light' as const : 'dark' as const));

export function ThemeToggle() {
    const theme = useTheme();
    const next = theme === 'light' ? 'dark' : 'light';
    return (
        <Button variant="ghost" aria-label={`Switch to ${next} theme`} onClick={() => {
            document.documentElement.dataset.theme = next;
            localStorage.setItem('theme', next);
        }}>
            {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
        </Button>
    );
}

export function UserMenu() {
    const { user, signOut } = useAuth();
    return (
        <div className="flex items-center gap-1">
            <ThemeToggle />
            <span className="hidden text-sm text-muted sm:inline">{user?.name}</span>
            <Button variant="ghost" onClick={signOut} aria-label="Sign out"><LogOut size={17} /></Button>
        </div>
    );
}
