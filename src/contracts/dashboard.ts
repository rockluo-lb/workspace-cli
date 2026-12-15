import { z } from 'zod';

const str = z.string();
const list = z.array(str);
const count = z.number().int().nonnegative();
export const keySchema = str.regex(/^[A-Z][A-Z0-9_]*-\d+$/);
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
const decision = z.object({
	stage: z.enum(['requirement', 'architecture']),
	digest: str.optional(),
	reasons: list,
	instruction: str,
});
const counts = z.object({ total: count, passed: count, failed: count, blocked: count, notCovered: count });
const event = z.object({ at: str, label: str });
export const summarySchema = z.object({
	jiraKey: keySchema,
	runId: str.nullable(),
	title: str,
	profile: z.enum(['quick', 'standard', 'complex']).optional(),
	mode: z.enum(['legacy', 'portable', 'strict']),
	status: str,
	displayStatus: z.enum(statuses),
	revision: str,
	steps: z.object({ total: count, committed: count }),
	acceptance: counts.nullable(),
	pendingDecision: decision.optional(),
	availableActions: z.array(z.never()),
	role: str.optional(),
	blocker: str.optional(),
	nextAction: str,
	latest: event.optional(),
});
const outcome = z.object({
	status: z.enum(['covered', 'passed', 'failed', 'blocked', 'not-covered']),
	reason: str.optional(),
	evidence: z.array(z.object({ kind: str.optional(), reference: str, observation: str })).optional(),
});
const attempt = z.object({
	id: str,
	role: str,
	dispatchedAt: str.optional(),
	acceptedAt: str.optional(),
	stoppedAt: str.optional(),
	verdict: str.optional(),
	notes: list,
	current: z.boolean().optional(),
});
export const detailSchema = summarySchema.extend({
	branch: str,
	currentStep: count.optional(),
	description: str,
	criteria: list,
	plan: z
		.object({
			summary: str,
			spec: str,
			risks: list,
			choices: list,
			scope: list,
			steps: z.array(z.object({ id: count, title: str, description: str, status: str, expectedFiles: list })),
		})
		.nullable(),
	timeline: z.array(event),
	scores: list,
	attempts: z.array(attempt),
	reviews: z.array(attempt),
	guidance: list,
	matrix: z.array(
		z.object({
			id: str,
			text: str,
			stepIds: z.array(count),
			verificationMethods: list.optional(),
			review: outcome.optional(),
			verification: outcome.optional(),
		})
	),
	artifacts: z.array(z.object({ id: str, name: str, type: str })),
	warnings: list,
});
export const overviewSchema = z.object({
	workspace: str,
	name: str,
	tasks: z.array(summarySchema),
	unreadable: list,
	counts: z.object({ running: count, pending: count, blocked: count, ready: count }),
});
export type Task = z.infer<typeof detailSchema>;
export type Summary = z.infer<typeof summarySchema>;
export type Overview = z.infer<typeof overviewSchema>;
