import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [react(), tailwindcss()],
    server: {
        host: '127.0.0.1',
        port: 5173,
        strictPort: true,
        // Cross-origin isolation is required by WebContainers.
        headers: { 'Cross-Origin-Embedder-Policy': 'credentialless', 'Cross-Origin-Opener-Policy': 'same-origin' },
        // One origin for the app and the API, so cookies work without CORS.
        proxy: {
            '/api': 'http://127.0.0.1:4000',
            '/socket.io': { target: 'http://127.0.0.1:4000', ws: true },
        },
    },
});
