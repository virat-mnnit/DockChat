import { FunctionCallingConfigMode, GoogleGenAI, ThinkingLevel } from '@google/genai';
import { config } from './config.ts';
import { filePath, MAX_FILE } from './projects.ts';

/** `request` is the person's own words; `input` adds the chat, files and current task. */
export interface AiRequest { system: string; input: string; request: string; signal: AbortSignal }
export type AiProvider = (request: AiRequest) => AsyncIterable<string>;

const FIRST_TEXT_MS = 25_000;

/** Overload, rate-limit and stalled responses, which another model can get past. */
export const isBusy = (error: unknown) => [429, 500, 503].includes((error as { status?: number }).status ?? 0);

/**
 * Streams from the first model that answers. A model that fails as busy, or sends no text in time,
 * is skipped. Once text has been shown there is no switching, because it would repeat.
 */
export async function* withFallback(
    models: string[],
    open: (model: string, signal: AbortSignal) => Promise<AsyncIterable<{ text?: string }>>,
    signal: AbortSignal,
    firstTextMs = FIRST_TEXT_MS,
) {
    for (const [index, model] of models.entries()) {
        const stall = new AbortController();
        const timer = setTimeout(() => stall.abort(), firstTextMs);
        let started = false;
        try {
            for await (const chunk of await open(model, AbortSignal.any([signal, stall.signal]))) {
                if (!chunk.text) continue;
                started = true;
                clearTimeout(timer);
                yield chunk.text;
            }
            if (started || signal.aborted) return;
            throw Object.assign(new Error(`${model} sent no text`), { status: 503 });
        } catch (error) {
            if (started || signal.aborted) throw error;
            const failure = stall.signal.aborted ? Object.assign(new Error(`${model} did not answer in time`), { status: 503 }) : error;
            if (!isBusy(failure) || index === models.length - 1) throw failure;
            console.warn(`Gemini ${model} is busy, switching model`);
        } finally {
            clearTimeout(timer);
        }
    }
}

const gemini = (apiKey: string): AiProvider => {
    const client = new GoogleGenAI({ apiKey });
    return request => withFallback(
        [config.GEMINI_MODEL, config.GEMINI_FALLBACK_MODEL],
        (model, abortSignal) => client.models.generateContentStream({
            model,
            contents: request.input,
            // Low thinking keeps the wait for the first words short.
            config: { systemInstruction: request.system, temperature: 0.4, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, abortSignal,
                // Files are written as text blocks; a tool call would arrive as an empty reply.
                toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.NONE } },
            },
        }),
        request.signal,
    );
};

/** Used when no API key is set. "__fail__" simulates a provider error. */
const mock: AiProvider = async function* ({ request: prompt, signal }) {
    if (prompt.includes('__fail__')) throw new Error('Mock provider failure');
    const server = `import { createServer } from 'node:http';\n\ncreateServer((req, res) => {\n  res.setHeader('content-type', 'text/html');\n  res.end('<h1>Hello from DockChat</h1>');\n}).listen(3000, () => console.log('Listening on 3000'));\n`;
    const pkg = `{\n  "name": "demo",\n  "type": "module",\n  "scripts": { "start": "node index.js" }\n}\n`;
    const reply = /server|app|express|api/i.test(prompt)
        ? `This is the **mock AI** (no Gemini key set). Here is a small web server:\n\n<<<FILE index.js>>>\n${server}<<<END>>>\n<<<FILE package.json>>>\n${pkg}<<<END>>>\n\nAccept the changes, then press Run.`
        : 'Hi! I am the **mock AI** because no Gemini key is set, so my answers are canned. Try `@ai create a server` to see file suggestions.';
    for (let i = 0; i < reply.length; i += 24) {
        if (signal.aborted) return;
        await new Promise(resolve => setTimeout(resolve, 15));
        yield reply.slice(i, i + 24);
    }
};

export const createProvider = (): AiProvider => (config.GEMINI_API_KEY ? gemini(config.GEMINI_API_KEY) : mock);

/** Splits a reply into chat text, plan steps and files, dropping unsafe paths and oversized files. */
export function parseReply(reply: string) {
    const files = new Map<string, string>();
    let plan: string[] = [];
    let text = reply.replace(/<<<PLAN>>>([\s\S]*?)<<<END>>>/g, (_all, body: string) => {
        plan = body.split('\n').map(line => line.replace(/^\s*(\d+[.)]|[-*])\s*/, '').trim().slice(0, 120)).filter(Boolean);
        return '';
    }).replace(/<<<FILE ([^\n>]+)>>>\r?\n([\s\S]*?)<<<END>>>/g, (_all, path: string, content: string) => {
        const safe = filePath.safeParse(path.trim());
        if (safe.success && content.length <= MAX_FILE && files.size < 30) files.set(safe.data, content);
        return '';
    });
    const deleted: string[] = [];
    text = text.replace(/^<<<DELETE ([^\n>]+)>>>[ \t\r]*$/gm, (_all, path: string) => {
        const safe = filePath.safeParse(path.trim());
        if (safe.success) deleted.push(safe.data);
        return '';
    });
    // A block with no end marker means the reply ran out of room.
    const cut = [...text.matchAll(/<<<FILE ([^\n>]+)>>>/g)].map(match => match[1]!.trim());
    text = text.split('<<<FILE')[0]!.replace(/\n{3,}/g, '\n\n').trim();
    return { text, plan, cut, deleted, files: [...files].map(([path, content]) => ({ path, content })) };
}
