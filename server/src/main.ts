import { createApp } from './app.ts';
import { config } from './config.ts';

const app = await createApp();
app.server.listen(config.PORT, config.HOST, () => {
    const store = config.MONGODB_URI ? 'MongoDB' : 'local JSON file';
    console.log(`API on http://${config.HOST}:${config.PORT} | store: ${store} | AI: ${config.GEMINI_API_KEY ? config.GEMINI_MODEL : 'mock'} | rate limits: ${config.REDIS_URL ? 'Redis' : 'memory'}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().finally(() => process.exit(0)));
}
