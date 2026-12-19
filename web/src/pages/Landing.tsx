import { MessageSquare, Play, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Logo, ThemeToggle } from '../components/ui.tsx';
import { useAuth } from '../lib/auth.tsx';

const features = [
    { icon: MessageSquare, title: 'Build together', text: 'Project rooms with saved history, roles and live updates.' },
    { icon: Sparkles, title: 'Ask @ai', text: 'Streaming answers. Review every file change before it lands.' },
    { icon: Play, title: 'Run it here', text: 'Your Node.js app runs in the browser with a live preview.' },
];

export function Landing() {
    const { user } = useAuth();
    const cta = 'inline-flex min-h-11 items-center rounded-lg px-5 font-medium';
    return (
        <div className="min-h-full">
            <header className="mx-auto flex max-w-5xl items-center justify-between p-4">
                <Logo />
                <div className="flex items-center gap-2">
                    <ThemeToggle />
                    {!user && <Link to="/login" className="text-sm font-medium">Sign in</Link>}
                </div>
            </header>
            <main className="mx-auto max-w-5xl px-4 py-16 text-center sm:py-24">
                <h1 className="mx-auto max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl">Chat, code and run it, in one dock.</h1>
                <p className="mx-auto mt-4 max-w-xl text-lg text-muted">A shared workspace where your team and an AI assistant turn a conversation into a running app.</p>
                <div className="mt-8 flex justify-center gap-3">
                    <Link to={user ? '/projects' : '/register'} className={`${cta} bg-accent text-white`}>{user ? 'Open your projects' : 'Get started'}</Link>
                </div>
                <ul className="mt-16 grid gap-4 text-left sm:grid-cols-3">
                    {features.map(({ icon: Icon, title, text }) => (
                        <li key={title} className="rounded-xl border border-line bg-surface p-5">
                            <Icon size={20} className="text-accent" aria-hidden />
                            <h2 className="mt-3 font-semibold">{title}</h2>
                            <p className="mt-1 text-sm text-muted">{text}</p>
                        </li>
                    ))}
                </ul>
            </main>
        </div>
    );
}
