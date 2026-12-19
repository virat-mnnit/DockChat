import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/jetbrains-mono/400.css';
import './index.css';
import { lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Skeleton, ToastProvider } from './components/ui.tsx';
import { AuthProvider, useAuth } from './lib/auth.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { Landing } from './pages/Landing.tsx';

// The editor and container runtime are large, so they load only when a project is opened.
const Workspace = lazy(() => import('./pages/Workspace.tsx').then(m => ({ default: m.Workspace })));

document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'dark';

function Private({ children }: { children: ReactNode }) {
    const { user, loading } = useAuth();
    const location = useLocation();
    if (loading) return <div className="p-8"><Skeleton className="h-24" /></div>;
    return user ? children : <Navigate to="/login" replace state={{ from: location.pathname }} />;
}

// Hot reload can run this module again; the page must still have only one React root.
const root: Root = import.meta.hot?.data.root ?? createRoot(document.getElementById('root')!);
if (import.meta.hot) import.meta.hot.data.root = root;

root.render(
    <StrictMode>
        <ToastProvider>
            <AuthProvider>
                <BrowserRouter>
                    <Routes>
                        <Route path="/" element={<Landing />} />
                        <Route path="/login" element={<AuthPage mode="login" />} />
                        <Route path="/register" element={<AuthPage mode="register" />} />
                        <Route path="/projects" element={<Private><Dashboard /></Private>} />
                        <Route path="/projects/:projectId" element={<Private><Suspense fallback={<div className="p-4"><Skeleton className="h-96" /></div>}><Workspace /></Suspense></Private>} />
                        <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                </BrowserRouter>
            </AuthProvider>
        </ToastProvider>
    </StrictMode>,
);
