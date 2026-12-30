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
	objective: str.optional(),
	activity: z.object({ kind: z.enum(['checks', 'screenshot', 'draft']), at: str }).optional(),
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

export function groupAgents(attempts: TaskAttempt[]) {
	const groups = new Map<string, TaskAttempt[]>();
	for (const attempt of attempts) {
		const owner = attempt.dev ?? (attempt.role.endsWith('-review') ? 'reviewer' : attempt.role);
		const group = groups.get(owner) ?? [];
		if (attempt.active) group.unshift(attempt);
		else group.push(attempt);
		groups.set(owner, group);
	}
	return Array.from(groups, ([owner, attempts]) => ({ owner, attempts })).sort(
		(a, b) => Number(!!b.attempts[0]?.active) - Number(!!a.attempts[0]?.active)
	);
}

export function isActiveDispatch(a: TaskAttempt) {
	return !!a.active && !!a.dispatchedAt && a.acceptedAt === undefined && a.stoppedAt === undefined;
}

export function agentState(a: TaskAttempt, now: number) {
	if (a.stoppedAt) return 'stopped';
	if (a.verdict) return a.verdict;
	if (!a.active) return 'unknown';
	if (a.activity?.kind === 'draft') return 'waiting';
	const at = Date.parse(a.activity?.at ?? a.dispatchedAt ?? '');
	if (now - at >= 10 * 60_000) return 'quiet';
	return a.activity && now >= at ? 'running' : 'assigned';
}
