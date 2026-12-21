import { z } from 'zod';
import { todoSchema, todoToken } from './todos.js';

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
export const decisionAction = z.enum(['approve', 'request-changes']);
export type DecisionAction = z.infer<typeof decisionAction>;
export const decisionInput = z.strictObject({
	requestId: z.uuid(),
	runId: str.nullable(),
	revision: str.regex(/^[a-f0-9]{64}$/),
	digest: str.regex(/^[a-f0-9]{64}$/),
	reason: str
		.trim()
		.min(1)
		.max(500)
		.regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
});
export const deleteTaskInput = decisionInput.pick({ runId: true, revision: true }).extend({
	workspace: str.regex(/^[a-f0-9]{12}$/),
});
export const todoInput = deleteTaskInput.extend({
	requestId: z.uuid(),
	runId: str.min(1),
	token: todoToken,
	done: z.boolean(),
});
export type DeleteTaskInput = z.infer<typeof deleteTaskInput>;
export const feedbackInput = decisionInput.omit({ digest: true }).extend({
	runId: str.min(1),
	acceptanceId: str.min(1).max(128),
	attemptId: z.uuid(),
});
export const fixInput = feedbackInput
	.omit({ reason: true })
	.extend({ feedbackId: z.uuid(), failed: z.boolean().optional(), fileIndexes: z.array(count).min(1).max(256) });
export type FeedbackInput = z.infer<typeof feedbackInput>;
export type FixInput = z.infer<typeof fixInput>;
export type DashboardAction = DecisionAction | 'feedback' | 'fixes';
export type DecisionInput = z.infer<typeof decisionInput>;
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
	status: str,
	displayStatus: z.enum(statuses),
	revision: str,
	steps: z.object({ total: count, committed: count }),
	acceptance: counts.nullable(),
	pendingDecision: decision.optional(),
	availableActions: z.array(decisionAction),
	canDelete: z.boolean(),
	pendingTodos: count.default(0),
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
	active: z.boolean().optional(),
	dev: str.optional(),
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
export const hostToolSchema = z.strictObject({
	kind: z.enum(['skill', 'mcp', 'tool']),
	name: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,159}$/),
	source: z.enum(['claude', 'host']),
	count: z.number().int().positive(),
});
export const detailSchema = summarySchema.extend({
	actionKind: str.optional(),
	fixes: z
		.array(
			z.object({
				id: str,
				description: str,
				commitMessage: str,
				dev: str.optional(),
				createdAt: str,
				completedAt: str.optional(),
				sha: str.optional(),
				note: str.optional(),
				expectedFiles: list,
				acceptanceIds: list.optional(),
				todoToken: str.optional(),
				reviewSource: z.object({ findingIds: list }).optional(),
				checks: z.array(z.object({ command: str, code: z.number() })).optional(),
			})
		)
		.optional(),
	todos: z.array(todoSchema).default([]),
	hosts: list.optional(),
	hostUsage: z.array(hostToolSchema).default([]),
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
			steps: z.array(
				z.object({
					id: count,
					title: str,
					description: str,
					status: str,
					origin: str.optional(),
					todoToken: todoToken.optional(),
					reviewSource: z.object({ attemptId: str, findingIds: list }).optional(),
					expectedFiles: list,
					dev: str.optional(),
				})
			),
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
			attemptId: str.optional(),
			canFeedback: z.boolean(),
			repairFiles: list,
			feedback: z.array(
				z.object({
					id: str,
					reason: str,
					author: str,
					at: str,
					attemptId: str,
					stepId: count.optional(),
					fixId: str.optional(),
					canFix: z.boolean(),
					state: z.enum(['open', 'coding', 'review', 'verify', 'passed']),
				})
			),
			verificationMethods: list.optional(),
			review: outcome.optional(),
			verification: outcome.optional(),
		})
	),
	artifacts: z.array(z.object({ id: str, name: str, type: str })),
	warnings: list,
});
export const overviewTaskSchema = summarySchema.extend({ workspace: str, project: str });
export const overviewSchema = z.object({
	workspace: str,
	approvalsEnabled: z.boolean(),
	feedbackEnabled: z.boolean(),
	name: str,
	tasks: z.array(overviewTaskSchema),
	unreadable: list,
	counts: z.object({ running: count, pending: count, blocked: count, ready: count }),
});
export type Task = z.infer<typeof detailSchema>;
export type Summary = z.infer<typeof overviewTaskSchema>;
export type Overview = z.infer<typeof overviewSchema>;
