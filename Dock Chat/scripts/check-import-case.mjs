// Fails when a relative import does not match the case of the file name in Git.
// Windows ignores case, Linux does not.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path/posix';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .split('\n').filter(f => f && existsSync(f));
const known = new Set(files);
const suffixes = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];
const importPattern = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
let failures = 0;

for (const file of files.filter(f => /\.(m?[jt]s|[jt]sx)$/.test(f))) {
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(importPattern)) {
        const target = path.join(path.dirname(file), spec);
        if (!suffixes.some(s => known.has(target + s))) {
            console.error(`${file}: "${spec}" does not match any file name exactly`);
            failures++;
        }
    }
}
if (failures) process.exit(1);
console.log('Import file name case: OK');
