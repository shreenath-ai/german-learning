import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app.js';
import { LocalModel, type Fetcher } from '../src/server/model.js';
import { CONTENT_VERSION, missions, isCorrect } from '../src/domain/content.js';

type Json = any;
// Test-only request fixtures; no real learner data or model credentials.
async function fixture(options: Parameters<typeof createApp>[0] = {}) {
  const app = await createApp(options);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const address = app.server.address();
  assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const request = async (path: string, method = 'GET', body?: unknown, token?: string, headers: Record<string,string> = {}) => {
    const response = await fetch(base + path, { method, headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, headers: response.headers, data: await response.json() as Json };
  };
  const signup = async (displayName = 'Synthetic learner') => (await request('/api/learners', 'POST', { displayName })).data;
  const start = async (token: string, missionId = 'home-discovery', eventId = 'start-event-01') =>
    request('/api/attempts', 'POST', { eventId, missionId, contentVersion: CONTENT_VERSION }, token);
  const close = async () => {
    await new Promise<void>((resolve, reject) => app.server.close(e => e ? reject(e) : resolve()));
    app.store.close();
  };
  return { ...app, base, request, signup, start, close };
}

test('health reports actual scope, no UI, disabled billing and unverified inference', async () => {
  const f = await fixture();
  try {
    const r = await f.request('/api/health');
    assert.equal(r.status, 200); assert.equal(r.data.billing, 'disabled');
    assert.equal(r.data.pricing, 'undecided'); assert.equal(r.data.uiIncluded, false);
    assert.equal(r.data.tutor.configured, false); assert.equal(r.data.tutor.realInferenceVerified, false);
  } finally { await f.close(); }
});

test('catalog is explicit draft content and hides task answer keys and hints', async () => {
  const f = await fixture();
  try {
    const r = await f.request('/api/catalog');
    assert.equal(r.data.scenes.length, 1); assert.equal(r.data.missions.length, 3);
    assert.match(r.data.reviewStatus, /draft/);
    assert.equal(r.data.certification, false);
    for (const m of r.data.missions) for (const task of m.tasks) {
      assert.equal(task.answers, undefined); assert.equal(task.hint, undefined);
    }
  } finally { await f.close(); }
});

test('signup returns an expiring local token; storage contains only token hash', async () => {
  const f = await fixture();
  try {
    const account = await f.signup();
    assert.equal(account.token.length, 43);
    const row = f.store.db.prepare('SELECT token_hash FROM learners WHERE id=?').get(account.profile.id) as { token_hash: string };
    assert.notEqual(row.token_hash, account.token);
    assert.equal((await f.request('/api/me', 'GET', undefined, account.token)).data.id, account.profile.id);
    assert.equal(account.profile.remindersEnabled, false);
  } finally { await f.close(); }
});

test('protected endpoints reject missing and invalid tokens', async () => {
  const f = await fixture();
  try {
    for (const token of [undefined, 'not-a-valid-token']) {
      assert.equal((await f.request('/api/progress', 'GET', undefined, token)).status, 401);
    }
  } finally { await f.close(); }
});

test('sessions expire according to server time', async () => {
  let now = new Date('2026-12-22T12:00:00Z');
  const f = await fixture({ clock: () => now });
  try {
    const account = await f.signup();
    now = new Date(now.getTime() + 31 * 86400_000);
    assert.equal((await f.request('/api/me', 'GET', undefined, account.token)).status, 401);
  } finally { await f.close(); }
});

test('mission completion records independent and assisted production separately', async () => {
  const f = await fixture();
  try {
    const { token } = await f.signup();
    const attempt = (await f.start(token)).data;
    const answer = (taskId: string, answer: string, eventId: string) => f.request(`/api/attempts/${attempt.id}/answer`, 'POST', { eventId, taskId, answer }, token);
    assert.equal((await answer('find-table', 'tisch', 'answer-01')).data.correct, true);
    const hint = await f.request(`/api/attempts/${attempt.id}/hint`, 'POST', { eventId: 'hint-0001', taskId: 'recall-cup' }, token);
    assert.equal(hint.status, 200);
    await answer('recall-cup', 'die Tasse', 'answer-02');
    const final = await answer('recall-shelf', '  DAS   REGAL! ', 'answer-03');
    assert.equal(final.data.attempt.status, 'completed');
    assert.equal(final.data.attempt.nextTask, null);
    const progress = (await f.request('/api/progress', 'GET', undefined, token)).data;
    assert.equal(progress.independentResponses, 2);
    assert.equal(progress.assistedResponses, 1);
    assert.equal(progress.independentProduction, 1);
    assert.deepEqual(progress.completedMissions, ['home-discovery']);
  } finally { await f.close(); }
});

test('incorrect answers do not advance and corrected retries are assisted', async () => {
  const f = await fixture();
  try {
    const { token } = await f.signup();
    const attempt = (await f.start(token)).data;
    const route = `/api/attempts/${attempt.id}/answer`;
    const wrong = await f.request(route, 'POST', { eventId: 'wrong-0001', taskId: 'find-table', answer: 'regal' }, token);
    assert.equal(wrong.data.correct, false); assert.equal(wrong.data.attempt.taskIndex, 0);
    const right = await f.request(route, 'POST', { eventId: 'right-0001', taskId: 'find-table', answer: 'tisch' }, token);
    assert.equal(right.data.attempt.evidence[0].assisted, true);
  } finally { await f.close(); }
});

test('out-of-order tasks and completed-attempt edits are rejected', async () => {
  const f = await fixture();
  try {
    const { token } = await f.signup();
    const a = (await f.start(token, 'home-placement')).data;
    const route = `/api/attempts/${a.id}/answer`;
    assert.equal((await f.request(route, 'POST', { eventId: 'order-0001', taskId: 'describe-cup', answer: 'auf dem Tisch' }, token)).status, 409);
    await f.request(route, 'POST', { eventId: 'order-0002', taskId: 'place-cup', answer: 'cup-on-table' }, token);
    await f.request(route, 'POST', { eventId: 'order-0003', taskId: 'describe-cup', answer: 'auf dem Tisch' }, token);
    assert.equal((await f.request(route, 'POST', { eventId: 'order-0004', taskId: 'describe-cup', answer: 'auf dem Tisch' }, token)).data.error.code, 'ATTEMPT_COMPLETED');
  } finally { await f.close(); }
});

test('natural short German repair phrases are accepted without a full sentence', () => {
  const task = missions.find(m => m.id === 'home-appointment')!.tasks[0]!;
  assert.equal(isCorrect(task, 'Wie bitte?'), true);
  assert.equal(isCorrect(task, 'Ko\u0308nnen Sie das bitte wiederholen?'), true);
  assert.equal(isCorrect(task, 'random unrelated phrase'), false);
});

test('content versions and unknown missions fail without leaving attempts', async () => {
  const f = await fixture();
  try {
    const { token } = await f.signup();
    assert.equal((await f.request('/api/attempts', 'POST', { eventId: 'version-01', missionId: 'home-discovery', contentVersion: 'old' }, token)).status, 409);
    assert.equal((await f.start(token, 'missing')).status, 404);
    assert.deepEqual((await f.request('/api/attempts', 'GET', undefined, token)).data, []);
  } finally { await f.close(); }
});

test('event retries are idempotent, including after current task has advanced', async () => {
  const f = await fixture();
  try {
    const { token } = await f.signup();
    const a = await f.start(token);
    const b = await f.start(token);
    assert.deepEqual(a.data, b.data);
    const input = { eventId: 'replay-0001', taskId: 'find-table', answer: 'tisch' };
    const route = `/api/attempts/${a.data.id}/answer`;
    const r1 = await f.request(route, 'POST', input, token);
    const r2 = await f.request(route, 'POST', input, token);
    assert.deepEqual(r1.data, r2.data);
    const conflict = await f.request(route, 'POST', { ...input, answer: 'regal' }, token);
    assert.equal(conflict.status, 409); assert.equal(conflict.data.error.code, 'EVENT_CONFLICT');
    assert.equal((await f.request('/api/progress', 'GET', undefined, token)).data.independentResponses, 1);
  } finally { await f.close(); }
});

test('another learner cannot access an attempt or export foreign records', async () => {
  const f = await fixture();
  try {
    const a = await f.signup('A'); const b = await f.signup('B');
    const attempt = (await f.start(a.token)).data;
    assert.equal((await f.request(`/api/attempts/${attempt.id}`, 'GET', undefined, b.token)).status, 404);
    assert.equal((await f.request(`/api/attempts/${attempt.id}/hint`, 'POST', { eventId: 'foreign-01', taskId: 'find-table' }, b.token)).status, 404);
    const exported = await f.request('/api/export', 'GET', undefined, b.token);
    assert.equal(exported.data.records.some((r: Json) => r.collection === 'attempts'), false);
    assert.equal(JSON.stringify(exported.data).includes(a.token), false);
  } finally { await f.close(); }
});

test('FSRS review persists actual state and duplicate review does not count twice', async () => {
  const f = await fixture({ clock: () => new Date('2026-12-22T12:00:00Z') });
  try {
    const { token, profile } = await f.signup();
    assert.equal((await f.request('/api/review/due', 'GET', undefined, token)).data.length, 6);
    const input = { eventId: 'review-0001', cardId: 'tisch', answer: 'der Tisch' };
    const first = await f.request('/api/review', 'POST', input, token);
    const repeat = await f.request('/api/review', 'POST', input, token);
    assert.equal(first.data.correct, true); assert.deepEqual(first.data, repeat.data);
    assert(new Date(first.data.nextDueAt).getTime() > Date.parse('2026-12-22T12:00:00Z'));
    const card = f.store.get<Json>(profile.id, 'cards', 'tisch');
    assert.equal(card.state.reps, 1); assert(card.state.stability > 0);
    assert.equal((await f.request('/api/progress', 'GET', undefined, token)).data.reviewEvents, 1);
    assert.equal((await f.request('/api/review', 'POST', { ...input, eventId: 'review-0002' }, token)).data.error.code, 'CARD_NOT_DUE');
  } finally { await f.close(); }
});

test('wrong recall is logged as a failed retrieval, not mastery', async () => {
  const f = await fixture();
  try {
    const { token } = await f.signup();
    const r = await f.request('/api/review', 'POST', { eventId: 'review-wrong', cardId: 'tasse', answer: 'das Tasse' }, token);
    assert.equal(r.data.correct, false); assert.equal(r.data.expected, 'die Tasse');
    assert.equal((await f.request('/api/progress', 'GET', undefined, token)).data.certification, false);
  } finally { await f.close(); }
});

test('database survives server restart with token, attempts and FSRS state intact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'deutschverse-test-'));
  let f = await fixture({ database: join(dir, 'test.sqlite') });
  try {
    const { token } = await f.signup();
    const attempt = (await f.start(token)).data;
    await f.request('/api/review', 'POST', { eventId: 'durable-0001', cardId: 'regal', answer: 'das Regal' }, token);
    await f.close();
    f = await fixture({ database: join(dir, 'test.sqlite') });
    assert.equal((await f.request(`/api/attempts/${attempt.id}`, 'GET', undefined, token)).data.id, attempt.id);
    assert.equal((await f.request('/api/progress', 'GET', undefined, token)).data.reviewEvents, 1);
    assert.equal((await f.request('/api/review/due', 'GET', undefined, token)).data.some((c: Json) => c.id === 'regal'), false);
  } finally { await f.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('deletion requires explicit confirmation, cascades data and revokes token', async () => {
  const f = await fixture();
  try {
    const a = await f.signup(); const b = await f.signup();
    await f.start(a.token);
    assert.equal((await f.request('/api/me', 'DELETE', undefined, a.token)).status, 400);
    assert.equal((await f.request('/api/me', 'DELETE', undefined, a.token, { 'X-Confirm-Delete': 'delete-my-data' })).status, 200);
    assert.equal((await f.request('/api/me', 'GET', undefined, a.token)).status, 401);
    assert.equal((await f.request('/api/me', 'GET', undefined, b.token)).status, 200);
    const count = f.store.db.prepare('SELECT count(*) AS n FROM records WHERE owner=?').get(a.profile.id) as { n: number };
    assert.equal(count.n, 0);
  } finally { await f.close(); }
});

test('strict request validation rejects privilege fields and wrong data types', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.request('/api/learners', 'POST', { displayName: 'A', pro: true })).status, 400);
    const { token } = await f.signup();
    assert.equal((await f.request('/api/review', 'POST', { eventId: 'typed-0001', cardId: 'tisch', answer: 42 }, token)).status, 400);
    assert.equal((await f.request('/api/tutor/jobs', 'POST', { eventId: 'typed-0002', sceneId: 'home', message: 'A'.repeat(501) }, token)).status, 400);
  } finally { await f.close(); }
});

test('malformed JSON, wrong content type and oversized bodies are rejected', async () => {
  const f = await fixture();
  try {
    const bad = await fetch(f.base + '/api/learners', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
    assert.equal(bad.status, 400);
    const type = await fetch(f.base + '/api/learners', { method: 'POST', body: 'text' });
    assert.equal(type.status, 415);
    assert.equal((await f.request('/api/learners', 'POST', { displayName: 'x'.repeat(17_000) })).status, 413);
  } finally { await f.close(); }
});

test('unapproved browser origins and hosts are denied; explicit integration origin works', async () => {
  const f = await fixture({ allowedOrigins: ['http://localhost:5173'] });
  try {
    assert.equal((await f.request('/api/catalog', 'GET', undefined, undefined, { Origin: 'https://unrelated.example' })).status, 403);
    const approved = await f.request('/api/catalog', 'GET', undefined, undefined, { Origin: 'http://localhost:5173' });
    assert.equal(approved.status, 200); assert.equal(approved.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    // fetch manages Host itself; exercise a real HTTP Host header with node:http.
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(f.base + '/api/health', { headers: { Host: 'unrelated.example' } }, response => {
        response.resume(); response.on('end', () => resolve(response.statusCode));
      });
      req.on('error', reject); req.end();
    });
    assert.equal(status, 421);
  } finally { await f.close(); }
});

test('no local model means explicit unavailable, not a fabricated conversation', async () => {
  const f = await fixture();
  try {
    const { token } = await f.signup();
    const r = await f.request('/api/tutor/jobs', 'POST', { eventId: 'no-model-01', sceneId: 'home', message: 'Guten Tag' }, token);
    assert.equal(r.status, 503); assert.equal(r.data.error.code, 'AI_NOT_CONFIGURED');
  } finally { await f.close(); }
});

function modelFixture(handler: Fetcher) { return new LocalModel({ url: 'http://127.0.0.1:9999/v1', name: 'synthetic-contract-fixture' }, handler); }

test('model transport refuses remote providers, credentials and redirects', async () => {
  for (const url of ['https://paid.example/v1', 'http://user:secret@localhost/v1', 'http://127.0.0.2/v1', 'http://localhost/v1?key=x']) {
    assert.throws(() => new LocalModel({ url, name: 'test' }));
  }
  const model = modelFixture(async (_input, options) => {
    assert.equal(options?.redirect, 'error');
    throw new Error('test redirect/network rejection');
  });
  await assert.rejects(() => model.reply('Hallo'), /not responding/);
});

test('model adapter validates bounded replies using an explicit stand-in, not real inference', async () => {
  let called = false;
  const model = modelFixture(async (url, options) => {
    called = true; assert.equal(String(url), 'http://127.0.0.1:9999/v1/chat/completions');
    const body = JSON.parse(String(options?.body)); assert.equal(body.max_tokens, 120);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Guten Tag. Passt Dienstag?' } }] }));
  });
  assert.equal((await model.reply('Hallo')).provider, 'local'); assert.equal(called, true);
  const invalid = modelFixture(async () => new Response(JSON.stringify({ choices: [] })));
  await assert.rejects(() => invalid.reply('Hallo'), /invalid response/);
  const oversized = modelFixture(async () => new Response('x'.repeat(40_000)));
  await assert.rejects(() => oversized.reply('Hallo'), /invalid response/);
});

test('tutor jobs are private, replay-safe and single-active with a tested worker lifecycle', async () => {
  const model = modelFixture(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Passt Dienstag?' } }] })));
  const f = await fixture({ model });
  try {
    const a = await f.signup(); const b = await f.signup();
    const input = { eventId: 'tutor-event-01', sceneId: 'home', message: 'Guten Tag' };
    const job = await f.request('/api/tutor/jobs', 'POST', input, a.token);
    assert.equal(job.status, 202);
    assert.deepEqual((await f.request('/api/tutor/jobs', 'POST', input, a.token)).data, job.data);
    assert.equal((await f.request('/api/tutor/jobs', 'POST', { ...input, eventId: 'tutor-event-02' }, a.token)).status, 409);
    assert.equal((await f.request(`/api/tutor/jobs/${job.data.id}`, 'GET', undefined, b.token)).status, 404);
    await f.tutor.processOne();
    const completed = await f.request(`/api/tutor/jobs/${job.data.id}`, 'GET', undefined, a.token);
    assert.equal(completed.data.state, 'completed'); assert.equal(completed.data.text, 'Passt Dienstag?');
    assert.equal((await f.request('/api/progress', 'GET', undefined, a.token)).data.independentResponses, 0);
  } finally { await f.close(); }
});

test('tutor model failure becomes an honest failed job; no mastery is awarded', async () => {
  const model = modelFixture(async () => { throw new Error('offline test'); });
  const f = await fixture({ model });
  try {
    const { token } = await f.signup();
    const job = await f.request('/api/tutor/jobs', 'POST', { eventId: 'failed-model', sceneId: 'home', message: 'Hallo' }, token);
    await f.tutor.processOne();
    const result = await f.request(`/api/tutor/jobs/${job.data.id}`, 'GET', undefined, token);
    assert.equal(result.data.state, 'failed'); assert.equal(result.data.error, 'MODEL_UNAVAILABLE');
    assert.equal(result.data.text, undefined);
  } finally { await f.close(); }
});

test('tutor daily allowance survives completed turns and cannot be bypassed with new event IDs', async () => {
  const model = modelFixture(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Hallo.' } }] })));
  const f = await fixture({ model });
  try {
    const { token } = await f.signup();
    for (let i=0; i<12; i++) {
      assert.equal((await f.request('/api/tutor/jobs', 'POST', { eventId: `quota-job-${i}`, sceneId: 'home', message: 'Hallo' }, token)).status, 202);
      await f.tutor.processOne();
    }
    const rejected = await f.request('/api/tutor/jobs', 'POST', { eventId: 'quota-job-last', sceneId: 'home', message: 'Hallo' }, token);
    assert.equal(rejected.status, 429); assert.equal(rejected.data.error.code, 'TUTOR_DAILY_LIMIT');
  } finally { await f.close(); }
});
