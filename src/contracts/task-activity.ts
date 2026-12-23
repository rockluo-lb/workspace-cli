import { z } from 'zod';

const str = z.string();
const list = z.array(str);
const count = z.number().int().nonnegative();
export const keySchema = str.regex(/^[A-Z][A-Z0-9_]*-\d+$/);
export const attemptSchema = z.object({
	active: z.boolean().optional(),
	dev: str.optional(),
	checks: z.object({ total: count, passed: count }).optional(),
	step: count.optional(),
	devAction: z.enum(['CREATE', 'RESUME', 'REPLACE']).optional(),
	sessionRef: str.optional(),
	incremental: z.boolean().optional(),
	id: str,
	role: str,
	dispatchedAt: str.optional(),
	acceptedAt: str.optional(),
	stoppedAt: str.optional(),
	verdict: str.optional(),
	notes: list,
	current: z.boolean().optional(),
});
export type TaskAttempt = z.infer<typeof attemptSchema>;

export const statuses = [
	'Planning',
	'Awaiting Decision',
	'Developing',
	'Reviewing',
	'Verifying',
	'Blocked',
	'Ready',
	'Aborted',
] as const;
export type TaskPhase = (typeof statuses)[number];
