import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AppError } from '../domain/contracts.js';

type Row = { data: string };
export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    const version = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version.user_version > 1) { this.db.close(); throw new Error('Database schema is newer than this application.'); }
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS learners (
        id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL,
        created_at TEXT NOT NULL, expires_at TEXT NOT NULL, profile TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS records (
        owner TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(owner,collection,id)
      );
      CREATE TABLE IF NOT EXISTS receipts (
        owner TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
        PRIMARY KEY(owner,key)
      );
      PRAGMA user_version=1;
    `);
  }
  close() { this.db.close(); }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  signup(displayName: string, now: Date) {
    const count = this.db.prepare('SELECT count(*) AS n FROM learners').get() as { n: number };
    if (count.n >= 100) throw new AppError(429, 'LOCAL_COHORT_FULL', 'This local development build has reached its account limit.');
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + 30 * 86400_000).toISOString();
    const profile = { id, displayName, remindersEnabled: false, createdAt: now.toISOString() };
    this.db.prepare('INSERT INTO learners VALUES (?,?,?,?,?)').run(id, hash(token), now.toISOString(), expiresAt, JSON.stringify(profile));
    return { profile, token, expiresAt };
  }
  authenticate(token: string | undefined, now: Date) {
    if (!token || token.length > 200) throw new AppError(401, 'UNAUTHENTICATED', 'A valid local learner token is required.');
    const row = this.db.prepare('SELECT id FROM learners WHERE token_hash=? AND expires_at>?').get(hash(token), now.toISOString()) as { id: string } | undefined;
    if (!row) throw new AppError(401, 'UNAUTHENTICATED', 'The learner token is invalid or expired.');
    return row.id;
  }
  profile(owner: string) {
    const row = this.db.prepare('SELECT profile FROM learners WHERE id=?').get(owner) as { profile: string } | undefined;
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Learner not found.');
    return JSON.parse(row.profile) as { id: string; displayName: string; remindersEnabled: boolean; createdAt: string };
  }
  get<T>(owner: string, collection: string, id: string): T | undefined {
    const row = this.db.prepare('SELECT data FROM records WHERE owner=? AND collection=? AND id=?').get(owner, collection, id) as Row | undefined;
    return row ? JSON.parse(row.data) as T : undefined;
  }
  list<T>(owner: string, collection: string): T[] {
    return (this.db.prepare('SELECT data FROM records WHERE owner=? AND collection=? ORDER BY id').all(owner, collection) as Row[]).map(r => JSON.parse(r.data) as T);
  }
  set(owner: string, collection: string, id: string, data: unknown) {
    this.db.prepare('INSERT INTO records VALUES (?,?,?,?) ON CONFLICT(owner,collection,id) DO UPDATE SET data=excluded.data')
      .run(owner, collection, id, JSON.stringify(data));
  }
  once<T>(owner: string, key: string, input: unknown, fn: () => T): T {
    const fingerprint = hash(JSON.stringify(input));
    return this.transaction(() => {
      const prior = this.db.prepare('SELECT fingerprint,result FROM receipts WHERE owner=? AND key=?').get(owner, key) as { fingerprint: string; result: string } | undefined;
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new AppError(409, 'EVENT_CONFLICT', 'This event ID was already used with different data.');
        return JSON.parse(prior.result) as T;
      }
      const result = fn();
      this.db.prepare('INSERT INTO receipts VALUES (?,?,?,?)').run(owner, key, fingerprint, JSON.stringify(result));
      return result;
    });
  }
  export(owner: string) {
    const rows = this.db.prepare('SELECT collection,id,data FROM records WHERE owner=? ORDER BY collection,id').all(owner) as { collection: string; id: string; data: string }[];
    return { schemaVersion: 1, profile: this.profile(owner), records: rows.map(r => ({ collection: r.collection, id: r.id, data: JSON.parse(r.data) as unknown })) };
  }
  delete(owner: string) { this.db.prepare('DELETE FROM learners WHERE id=?').run(owner); }
}

function hash(value: string) { return createHash('sha256').update(value).digest('hex'); }
