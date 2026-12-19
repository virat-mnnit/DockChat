import { expect, test } from 'vitest';
import { withFallback } from '../src/ai.ts';

test('a stalled or busy model is replaced by the next one', async () => {
    const tried: string[] = [];
    const open = async (model: string, signal: AbortSignal) => {
        tried.push(model);
        if (model === 'busy') throw Object.assign(new Error('high demand'), { status: 503 });
        return (async function* () {
            if (model === 'stalled') {
                await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
            }
            yield { text: 'hello' };
        })();
    };

    let reply = '';
    for await (const text of withFallback(['busy', 'stalled', 'good'], open, new AbortController().signal, 30)) reply += text;

    expect(reply).toBe('hello');
    expect(tried).toEqual(['busy', 'stalled', 'good']);
});
