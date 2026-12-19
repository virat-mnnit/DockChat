// Stand-in for Gemini when AI_PROVIDER=mock. Returns the same JSON string shape as the real service.
// "__fail__" and "__invalid__" in a prompt simulate a provider error and a non-JSON reply.
export function mockResult(prompt: string): string {
    if (prompt.includes('__fail__')) throw new Error('Mock AI provider failure');
    if (prompt.includes('__invalid__')) return 'this is not JSON';
    if (!/server|express/i.test(prompt)) return JSON.stringify({ text: 'Mock reply' });

    const app = `const http = require('http');\nhttp.createServer((req, res) => res.end('Hello from the mock')).listen(3000);\n`;
    const pkg = JSON.stringify({ name: 'mock-app', version: '1.0.0', scripts: { start: 'node app.js' } }, null, 2);
    return JSON.stringify({
        text: 'Mock server files',
        fileTree: { 'app.js': { file: { contents: app } }, 'package.json': { file: { contents: pkg } } },
    });
}
