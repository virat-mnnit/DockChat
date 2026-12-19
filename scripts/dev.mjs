// Runs the API and the web dev server together. Ctrl+C stops both.
import { spawn } from 'node:child_process';

for (const app of ['server', 'web']) {
    spawn(`npm run dev -w ${app}`, { stdio: 'inherit', shell: true });
}
