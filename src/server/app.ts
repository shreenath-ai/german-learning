import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { ZodError } from 'zod';
import { CONTENT_VERSION } from '../domain/content.js';
import { AppError } from '../domain/contracts.js';
import { Learning } from '../domain/learning.js';
import { LocalModel } from './model.js';
import { Store } from './store.js';
import { Tutor } from './tutor.js';

export type AppOptions = { database?: string; model?: LocalModel; clock?: () => Date; allowedOrigins?: string[] };

export async function createApp(options: AppOptions = {}) {
  const clock = options.clock ?? (() => new Date());
  const store = new Store(options.database ?? ':memory:');
  const learning = await Learning.create(store, clock);
  const tutor = new Tutor(store, options.model, clock);
  const allowedOrigins = new Set(options.allowedOrigins ?? []);
  const rate = new Map<string, { started: number; count: number }>();
  const server = createServer((req, res) => { void handle(req, res); });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 100;

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('X-Content-Version', CONTENT_VERSION);
    try {
      let host: URL;
      try { host = new URL(`http://${req.headers.host ?? ''}`); }
      catch { throw new AppError(421, 'HOST_REJECTED', 'Invalid local development host.'); }
      if (!['127.0.0.1', 'localhost'].includes(host.hostname) || host.username || host.password || host.pathname !== '/' || host.search || host.hash) {
        throw new AppError(421, 'HOST_REJECTED', 'Only a local development host is supported.');
      }
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.has(origin)) throw new AppError(403, 'ORIGIN_REJECTED', 'This browser origin is not allowed.');
      if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Confirm-Delete');
        res.writeHead(204); res.end(); return;
      }
      const now = clock().getTime();
      const ip = req.socket.remoteAddress ?? 'unknown';
      const bucket = rate.get(ip);
      if (!bucket || now - bucket.started >= 60_000) rate.set(ip, { started: now, count: 1 });
      else if (++bucket.count > 120) throw new AppError(429, 'RATE_LIMIT', 'Please retry in a minute.');
      if (rate.size > 1000) for (const [key, value] of rate) if (now - value.started >= 60_000) rate.delete(key);
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname;
      const method = req.method;
      if (method === 'GET' && path === '/api/health') {
        send(res, 200, { status: 'ok', version: '0.1.0', contentVersion: CONTENT_VERSION,
          scope: 'local-engineering-foundation', billing: 'disabled', pricing: 'undecided', uiIncluded: false,
          cloudSync: false, tutor: tutor.availability() }); return;
      }
      if (method === 'GET' && path === '/api/catalog') { send(res, 200, learning.catalog()); return; }
      if (method === 'POST' && path === '/api/learners') { send(res, 201, learning.signup(await body(req))); return; }
      const bearer = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
      const owner = store.authenticate(bearer, clock());
      if (method === 'GET' && path === '/api/me') { send(res, 200, store.profile(owner)); return; }
      if (method === 'GET' && path === '/api/progress') { send(res, 200, learning.progress(owner)); return; }
      if (method === 'GET' && path === '/api/attempts') { send(res, 200, learning.attempts(owner)); return; }
      if (method === 'POST' && path === '/api/attempts') { send(res, 201, learning.start(owner, await body(req))); return; }
      const attemptMatch = path.match(/^\/api\/attempts\/([a-f0-9-]+)(?:\/(answer|hint))?$/);
      if (attemptMatch) {
        const id = attemptMatch[1]!;
        if (method === 'GET' && !attemptMatch[2]) { send(res, 200, learning.getAttempt(owner, id)); return; }
        if (method === 'POST' && attemptMatch[2] === 'answer') { send(res, 200, learning.answer(owner, id, await body(req))); return; }
        if (method === 'POST' && attemptMatch[2] === 'hint') { send(res, 200, learning.hint(owner, id, await body(req))); return; }
      }
      if (method === 'GET' && path === '/api/review/due') { send(res, 200, learning.due(owner)); return; }
      if (method === 'POST' && path === '/api/review') { send(res, 200, learning.review(owner, await body(req))); return; }
      if (method === 'GET' && path === '/api/tutor/availability') { send(res, 200, tutor.availability()); return; }
      if (method === 'POST' && path === '/api/tutor/jobs') { send(res, 202, tutor.submit(owner, await body(req))); return; }
      const jobMatch = path.match(/^\/api\/tutor\/jobs\/([a-f0-9-]+)$/);
      if (method === 'GET' && jobMatch) { send(res, 200, tutor.get(owner, jobMatch[1]!)); return; }
      if (method === 'GET' && path === '/api/export') {
        res.setHeader('Content-Disposition', 'attachment; filename="deutschverse-progress.json"');
        send(res, 200, store.export(owner)); return;
      }
      if (method === 'DELETE' && path === '/api/me') {
        if (req.headers['x-confirm-delete'] !== 'delete-my-data') throw new AppError(400, 'DELETE_CONFIRMATION', 'Explicit deletion confirmation is required.');
        store.delete(owner); send(res, 200, { deleted: true }); return;
      }
      throw new AppError(404, 'ROUTE_NOT_FOUND', 'API route not found.');
    } catch (error) {
      if (error instanceof ZodError) send(res, 400, { error: { code: 'INVALID_INPUT', message: 'The request does not match the endpoint contract.', fields: error.issues.map(i => i.path.join('.')) } });
      else if (error instanceof AppError) send(res, error.status, { error: { code: error.code, message: error.message } });
      else if (error instanceof SyntaxError) send(res, 400, { error: { code: 'INVALID_JSON', message: 'The request must contain valid JSON.' } });
      else send(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } });
    }
  }
  return { server, store, learning, tutor };
}

async function body(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') throw new AppError(415, 'CONTENT_TYPE', 'Use application/json.');
  const max = 16_384;
  if (Number(req.headers['content-length'] ?? 0) > max) throw new AppError(413, 'BODY_LIMIT', 'The request is too large.');
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += Buffer.byteLength(chunk);
    if (total <= max) chunks.push(Buffer.from(chunk));
  }
  if (total > max) throw new AppError(413, 'BODY_LIMIT', 'The request is too large.');
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
function send(res: ServerResponse, status: number, data: unknown) {
  if (res.writableEnded) return;
  res.writeHead(status); res.end(JSON.stringify(data));
}
