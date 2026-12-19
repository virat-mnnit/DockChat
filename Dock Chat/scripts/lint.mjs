// Lints both apps even if the first one fails.
import { spawnSync } from 'node:child_process';

const failed = ['backend', 'frontend'].filter(app =>
    spawnSync(`npm --prefix ${app} run lint`, { stdio: 'inherit', shell: true }).status !== 0);
process.exit(failed.length ? 1 : 0);
