import { expect, test } from 'vitest';
import { checkProject, runAgent } from '../src/agent.ts';
import type { AiRequest } from '../src/ai.ts';

const file = (path: string, content: string) => `<<<FILE ${path}>>>\n${content}\n<<<END>>>\n`;

test('plans, builds each step, then fixes what the checks find', async () => {
    const replies = [
        'On it.\n<<<PLAN>>>\n1. Server\n2. Page\n<<<END>>>',
        file('package.json', '{"scripts":{"start":"node server.js"}}') + file('server.js', 'console.log(1);'),
        file('public/index.html', '<script src="app.js"></script>'),
        file('public/app.js', 'console.log(2);') + 'A small page.',
    ];
    const inputs: string[] = [];
    const ai = async function* ({ input }: AiRequest) {
        inputs.push(input);
        yield replies[inputs.length - 1]!;
    };
    const progress: string[] = [];

    const result = await runAgent({
        ai, request: 'build it', from: 'Asha', members: [{ name: 'Asha', role: 'owner' }], files: [],
        history: [{ id: '1', projectId: 'p', seq: 1, kind: 'user', senderId: 'u', senderName: 'Ravi', clientId: 'c', text: 'ship on Friday', createdAt: '2026-01-01T10:00:00.000Z' }],
        signal: new AbortController().signal,
        onSteps: steps => progress.push(steps.map(s => s.status).join()),
        onText: () => {},
    });

    expect(inputs[0]).toContain('Ravi: ship on Friday');
    expect(inputs[3]).toContain('loads app.js, which does not exist');
    expect(progress).toEqual(['doing,todo', 'done,doing', 'done,done,doing']);
    expect(result.files.map(f => f.path)).toEqual(['package.json', 'server.js', 'public/index.html', 'public/app.js']);
    expect(result.text).toBe('On it.\n\n- ✓ Server\n- ✓ Page\n\nA small page.');
});

test('checks catch syntax errors and missing imports', () => {
    const problems = checkProject(new Map([
        ['package.json', '{"scripts":{"start":"node a.js"}}'],
        ['a.js', "import b from './b.js';"],
        ['c.js', 'const = 1;'],
    ]));
    expect(problems).toHaveLength(2);
});

test('catches a React app whose start script never builds it', () => {
    const problems = checkProject(new Map([
        ['package.json', '{"scripts":{"start":"node server.js"},"dependencies":{"react":"1"}}'],
        ['server.js', "import express from 'express';\nexpress.static(join(dir, 'dist'));"],
        ['src/App.jsx', "import React from 'react';\nexport default () => <div className=\"bg-slate-100\" />;"],
    ]));
    expect(problems.join('\n')).toMatch(/never builds it/);
    expect(problems.join('\n')).toMatch(/JSX cannot run/);
    expect(problems.join('\n')).toMatch(/Tailwind/);
    expect(problems.join('\n')).toMatch(/imports express/);
});

test('can delete old files when asked to start over', async () => {
    const ai = async function* () {
        yield '<<<DELETE old.js>>>\n' + file('package.json', '{"scripts":{"start":"node a.js"}}') + file('a.js', '1;') + 'Replaced.';
    };
    const result = await runAgent({
        ai, request: 'start over', from: 'A', members: [], history: [], signal: new AbortController().signal,
        files: [{ path: 'old.js', content: 'x', version: 3 }], onSteps: () => {}, onText: () => {},
    });
    expect(result.files.find(f => f.path === 'old.js')).toEqual({ path: 'old.js', content: '', baseVersion: 3, deleted: true });
});

test('retries a busy service, and never deletes files when it has to stop early', async () => {
    let calls = 0;
    const busy = () => Object.assign(new Error('busy'), { status: 503 });
    const ai = async function* () {
        calls++;
        if (calls === 1 || calls > 3) throw busy();
        yield calls === 2 ? '<<<PLAN>>>\n1. A\n2. B\n<<<END>>>' : '<<<DELETE old.js>>>\n' + file('a.js', '1;');
    };
    const result = await runAgent({
        ai, request: 'start over', from: 'A', members: [], history: [], signal: new AbortController().signal,
        files: [{ path: 'old.js', content: 'x', version: 1 }], onSteps: () => {}, onText: () => {}, retryDelays: [1],
    });
    expect(calls).toBe(5);
    expect(result.files.map(f => f.path)).toEqual(['a.js']);
});
