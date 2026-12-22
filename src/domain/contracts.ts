import { z } from 'zod';

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const eventId = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/);
export const signupSchema = z.object({ displayName: z.string().trim().min(1).max(60) }).strict();
export const startSchema = z.object({ eventId, missionId: z.string().min(1).max(100), contentVersion: z.string().max(100) }).strict();
export const answerSchema = z.object({ eventId, taskId: z.string().min(1).max(100), answer: z.string().trim().min(1).max(500) }).strict();
export const hintSchema = z.object({ eventId, taskId: z.string().min(1).max(100) }).strict();
export const reviewSchema = z.object({ eventId, cardId: z.string().min(1).max(100), answer: z.string().trim().min(1).max(500) }).strict();
export const tutorSchema = z.object({ eventId, sceneId: z.literal('home'), message: z.string().trim().min(1).max(500) }).strict();

export type Evidence = { taskId: string; kind: string; assisted: boolean; recordedAt: string };
export type Attempt = {
  id: string; missionId: string; contentVersion: string;
  taskIndex: number; status: 'in-progress' | 'completed';
  assistance: Record<string, boolean>; evidence: Evidence[];
  createdAt: string; updatedAt: string;
};
