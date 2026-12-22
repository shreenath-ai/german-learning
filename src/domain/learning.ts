import { randomUUID } from 'node:crypto';
import { DefaultScheduler, Rating, type DefaultSchedulerCard } from 'ts-fsrs';
import { CONTENT_VERSION, catalog, isCorrect, lexicon, missions, normalizedAnswer } from './content.js';
import { AppError, answerSchema, hintSchema, reviewSchema, signupSchema, startSchema, type Attempt } from './contracts.js';
import { Store } from '../server/store.js';

export const SCHEDULER_VERSION = 'ts-fsrs@6.0.1/FSRS-7';
type MemoryRecord = { id: string; schedulerVersion: string; state: DefaultSchedulerCard };

export class Learning {
  private constructor(readonly store: Store, private scheduler: DefaultScheduler, private clock: () => Date) {}
  static async create(store: Store, clock = () => new Date()) {
    return new Learning(store, await DefaultScheduler(), clock);
  }
  catalog() { return catalog(); }
  signup(raw: unknown) {
    const input = signupSchema.parse(raw);
    return this.store.transaction(() => {
      const now = this.clock();
      const account = this.store.signup(input.displayName, now);
      for (const word of lexicon) {
        const state = { ...this.scheduler.newCard({ now }), cardId: word.id };
        this.store.set(account.profile.id, 'cards', word.id, { id: word.id, schedulerVersion: SCHEDULER_VERSION, state });
      }
      return account;
    });
  }
  attempts(owner: string) { return this.store.list<Attempt>(owner, 'attempts').map(a => this.presentAttempt(a)); }
  start(owner: string, raw: unknown) {
    const input = startSchema.parse(raw);
    return this.store.once(owner, `start:${input.eventId}`, input, () => {
      if (input.contentVersion !== CONTENT_VERSION) throw new AppError(409, 'CONTENT_VERSION', 'Reload the current catalog before starting.');
      const mission = missions.find(m => m.id === input.missionId);
      if (!mission) throw new AppError(404, 'MISSION_NOT_FOUND', 'Mission not found.');
      const now = this.clock().toISOString();
      const attempt: Attempt = { id: randomUUID(), missionId: mission.id, contentVersion: CONTENT_VERSION,
        taskIndex: 0, status: 'in-progress', assistance: {}, evidence: [], createdAt: now, updatedAt: now };
      this.store.set(owner, 'attempts', attempt.id, attempt);
      return this.presentAttempt(attempt);
    });
  }
  getAttempt(owner: string, id: string) { return this.presentAttempt(this.loadAttempt(owner, id)); }
  hint(owner: string, id: string, raw: unknown) {
    const input = hintSchema.parse(raw);
    return this.store.once(owner, `hint:${input.eventId}`, { id, ...input }, () => {
      const attempt = this.loadAttempt(owner, id);
      const task = this.currentTask(attempt, input.taskId);
      attempt.assistance[task.id] = true;
      attempt.updatedAt = this.clock().toISOString();
      this.store.set(owner, 'attempts', id, attempt);
      return { hint: task.hint, attempt: this.presentAttempt(attempt) };
    });
  }
  answer(owner: string, id: string, raw: unknown) {
    const input = answerSchema.parse(raw);
    return this.store.once(owner, `answer:${input.eventId}`, { id, ...input }, () => {
      const attempt = this.loadAttempt(owner, id);
      const task = this.currentTask(attempt, input.taskId);
      const correct = isCorrect(task, input.answer);
      const now = this.clock().toISOString();
      if (correct) {
        attempt.evidence.push({ taskId: task.id, kind: task.kind, assisted: !!attempt.assistance[task.id], recordedAt: now });
        attempt.taskIndex++;
        if (attempt.taskIndex === this.mission(attempt).tasks.length) attempt.status = 'completed';
      } else {
        // Feedback supplies information. A subsequent correct retry is not independent recall.
        attempt.assistance[task.id] = true;
      }
      attempt.updatedAt = now;
      this.store.set(owner, 'attempts', id, attempt);
      return { correct, feedback: task.explanation, attempt: this.presentAttempt(attempt) };
    });
  }
  due(owner: string) {
    return this.store.list<MemoryRecord>(owner, 'cards').filter(c => new Date(c.state.dueAt).getTime() <= this.clock().getTime())
      .map(c => {
        const word = lexicon.find(w => w.id === c.id)!;
        return { id: c.id, prompt: `Write the German word for ${word.gloss}, including its article.`, dueAt: c.state.dueAt, mode: 'production' };
      });
  }
  review(owner: string, raw: unknown) {
    const input = reviewSchema.parse(raw);
    return this.store.once(owner, `review:${input.eventId}`, input, () => {
      const record = this.store.get<MemoryRecord>(owner, 'cards', input.cardId);
      const word = lexicon.find(w => w.id === input.cardId);
      if (!record || !word) throw new AppError(404, 'CARD_NOT_FOUND', 'Review card not found.');
      if (record.schedulerVersion !== SCHEDULER_VERSION) throw new AppError(409, 'SCHEDULER_VERSION', 'This card requires an explicit scheduler migration.');
      const now = this.clock();
      const state = reviveCard(record.state);
      if (state.dueAt.getTime() > now.getTime()) throw new AppError(409, 'CARD_NOT_DUE', 'This card is already scheduled for later.');
      const expected = `${word.article} ${word.lemma}`;
      const correct = normalizedAnswer(input.answer) === normalizedAnswer(expected);
      const result = this.scheduler.review({ card: state, now, grade: correct ? Rating.Good : Rating.Again });
      this.store.set(owner, 'cards', word.id, { ...record, state: result.card });
      const event = { eventId: input.eventId, cardId: word.id, correct, schedulerVersion: SCHEDULER_VERSION,
        recordedAt: now.toISOString(), nextDueAt: result.card.dueAt, revlog: result.revlog };
      this.store.set(owner, 'review-events', input.eventId, event);
      return { correct, expected, nextDueAt: result.card.dueAt, schedulerVersion: SCHEDULER_VERSION };
    });
  }
  progress(owner: string) {
    const attempts = this.store.list<Attempt>(owner, 'attempts');
    const evidence = attempts.flatMap(a => a.evidence);
    return {
      attempts: attempts.length,
      completedMissions: [...new Set(attempts.filter(a => a.status === 'completed').map(a => a.missionId))],
      independentResponses: evidence.filter(e => !e.assisted).length,
      assistedResponses: evidence.filter(e => e.assisted).length,
      independentProduction: evidence.filter(e => !e.assisted && e.kind === 'production').length,
      reviewEvents: this.store.list(owner, 'review-events').length,
      dueCards: this.due(owner).length,
      certification: false,
    };
  }
  private loadAttempt(owner: string, id: string) {
    const attempt = this.store.get<Attempt>(owner, 'attempts', id);
    if (!attempt) throw new AppError(404, 'ATTEMPT_NOT_FOUND', 'Attempt not found.');
    if (attempt.contentVersion !== CONTENT_VERSION) throw new AppError(409, 'CONTENT_VERSION', 'Attempt requires its original content version.');
    return attempt;
  }
  private mission(attempt: Attempt) {
    const mission = missions.find(m => m.id === attempt.missionId);
    if (!mission) throw new AppError(409, 'CONTENT_MISSING', 'The attempt content is unavailable.');
    return mission;
  }
  private currentTask(attempt: Attempt, taskId: string) {
    if (attempt.status === 'completed') throw new AppError(409, 'ATTEMPT_COMPLETED', 'This mission is already complete.');
    const task = this.mission(attempt).tasks[attempt.taskIndex];
    if (!task || task.id !== taskId) throw new AppError(409, 'TASK_ORDER', 'Answer the current task before advancing.');
    return task;
  }
  private presentAttempt(attempt: Attempt) {
    const task = this.mission(attempt).tasks[attempt.taskIndex];
    return { ...attempt, nextTask: task ? { id: task.id, kind: task.kind, prompt: task.prompt, options: task.options } : null };
  }
}

function reviveCard(state: DefaultSchedulerCard): DefaultSchedulerCard {
  return { ...state, dueAt: new Date(state.dueAt), lastReviewAt: state.lastReviewAt ? new Date(state.lastReviewAt) : null };
}
