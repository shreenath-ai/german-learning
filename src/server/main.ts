import { createApp } from './app.js';
import { LocalModel } from './model.js';

const port = Number(process.env.DEUTSCHVERSE_PORT ?? 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid DEUTSCHVERSE_PORT.');
const modelUrl = process.env.DEUTSCHVERSE_MODEL_URL?.trim();
const model = modelUrl ? new LocalModel({ url: modelUrl, name: process.env.DEUTSCHVERSE_MODEL_NAME ?? '', key: process.env.DEUTSCHVERSE_MODEL_KEY }) : undefined;
const app = await createApp({ database: process.env.DEUTSCHVERSE_DATABASE ?? '.local/deutschverse.sqlite', model,
  allowedOrigins: (process.env.DEUTSCHVERSE_ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean) });

app.server.listen(port, '127.0.0.1', () => {
  console.log(`DeutschVerse local engineering API: http://127.0.0.1:${port}/api/health`);
  console.log('UI/UX excluded. Billing disabled. No cloud services activated.');
});

let workerTask: Promise<unknown> | undefined;
const worker = setInterval(() => {
  if (!workerTask) workerTask = app.tutor.processOne()
    .catch(() => { console.error('Local tutor worker failed; inspect the job status.'); })
    .finally(() => { workerTask = undefined; });
}, 1000);
worker.unref();

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(worker);
  app.server.close(() => { void (workerTask ?? Promise.resolve()).finally(() => { app.store.close(); }); });
  app.server.closeIdleConnections();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
