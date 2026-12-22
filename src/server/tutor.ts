import { randomUUID } from 'node:crypto';
import { AppError, tutorSchema } from '../domain/contracts.js';
import { Store } from './store.js';
import { LocalModel } from './model.js';

export type TutorJob = {
  id: string; message: string; state: 'queued' | 'running' | 'completed' | 'failed';
  createdAt: string; completedAt?: string; text?: string; error?: string; provider?: 'local'; model?: string;
};

export class Tutor {
  private busy = false;
  constructor(private store: Store, private model?: LocalModel, private clock = () => new Date()) {
    // Recover process interruption honestly, without generating a fake answer or rerunning a completed turn.
    const rows = this.store.db.prepare("SELECT owner,id,data FROM records WHERE collection='tutor-jobs'").all() as { owner: string; id: string; data: string }[];
    for (const row of rows) {
      const job = JSON.parse(row.data) as TutorJob;
      if (job.state === 'running') this.store.set(row.owner, 'tutor-jobs', row.id, { ...job, state: 'failed', error: 'WORKER_INTERRUPTED' });
    }
  }
  availability() { return { configured: !!this.model, mode: 'local-development', realInferenceVerified: false, paidFallback: false }; }
  submit(owner: string, raw: unknown) {
    const input = tutorSchema.parse(raw);
    return this.store.once(owner, `tutor:${input.eventId}`, input, () => {
      if (!this.model) throw new AppError(503, 'AI_NOT_CONFIGURED', 'Actual AI is unavailable until a local model is configured. Guided missions remain available.');
      const jobs = this.store.list<TutorJob>(owner, 'tutor-jobs');
      if (jobs.some(j => ['queued', 'running'].includes(j.state))) throw new AppError(409, 'TUTOR_BUSY', 'Finish the existing turn before starting another.');
      const today = this.clock().toISOString().slice(0, 10);
      if (jobs.filter(j => j.createdAt.startsWith(today) && j.state !== 'failed').length >= 12) throw new AppError(429, 'TUTOR_DAILY_LIMIT', 'The local beta allows twelve turns per UTC day.');
      const pending = this.store.db.prepare("SELECT count(*) AS n FROM records WHERE collection='tutor-jobs' AND json_extract(data,'$.state') IN ('queued','running')").get() as { n: number };
      if (pending.n >= 10) throw new AppError(429, 'TUTOR_QUEUE_FULL', 'The local model queue is full. Try again later.');
      const job: TutorJob = { id: randomUUID(), message: input.message, state: 'queued', createdAt: this.clock().toISOString() };
      this.store.set(owner, 'tutor-jobs', job.id, job);
      return { id: job.id, state: job.state };
    });
  }
  get(owner: string, id: string) {
    const job = this.store.get<TutorJob>(owner, 'tutor-jobs', id);
    if (!job) throw new AppError(404, 'JOB_NOT_FOUND', 'Tutor job not found.');
    return job;
  }
  async processOne() {
    if (this.busy || !this.model) return false;
    const row = this.store.db.prepare("SELECT owner,id,data FROM records WHERE collection='tutor-jobs' AND json_extract(data,'$.state')='queued' ORDER BY json_extract(data,'$.createdAt'),id LIMIT 1").get() as { owner: string; id: string; data: string } | undefined;
    if (!row) return false;
    const job = JSON.parse(row.data) as TutorJob;
    if (this.clock().getTime() - new Date(job.createdAt).getTime() > 5 * 60_000) {
      this.store.set(row.owner, 'tutor-jobs', row.id, { ...job, state: 'failed', error: 'QUEUE_EXPIRED' });
      return true;
    }
    this.busy = true;
    this.store.set(row.owner, 'tutor-jobs', row.id, { ...job, state: 'running' });
    try {
      const result = await this.model.reply(job.message);
      // The learner may have deleted their account while inference was running.
      if (this.store.get(row.owner, 'tutor-jobs', row.id)) this.store.set(row.owner, 'tutor-jobs', row.id, {
        ...job, ...result, state: 'completed', completedAt: this.clock().toISOString(),
      });
    } catch (error) {
      if (this.store.get(row.owner, 'tutor-jobs', row.id)) this.store.set(row.owner, 'tutor-jobs', row.id, {
        ...job, state: 'failed', error: error instanceof AppError ? error.code : 'MODEL_ERROR', completedAt: this.clock().toISOString(),
      });
    } finally { this.busy = false; }
    return true;
  }
}
