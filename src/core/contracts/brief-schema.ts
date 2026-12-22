import { z } from 'zod';
import { devSchema } from '../../contracts/dev.js';
import { classificationSchema } from '../routing/profile.js';
import { planTraceFields } from './plan-trace-schema.js';
import { evidenceKind, taskSpecSchema } from './task-spec.js';

export const CONTRACT_VERSION = '1.0.0' as const;
export const roleSchema = z.enum(['lead', 'coding', 'plan-review', 'branch-review', 'verify']);
const text = z.string().trim().min(1);

/** Snapshot identity, not a promise of deterministic model output. */
export const runIdentitySchema = z.strictObject({
	contractVersion: z.literal(CONTRACT_VERSION),
	runId: text,
	attemptId: text,
	jiraKey: text,
});

export const contextSourceSchema = z.strictObject({
	id: text,
	kind: z.enum(['code', 'rule', 'issue', 'confluence', 'figma', 'lesson', 'decision', 'handoff', 'attachment']),
	/** file:line, issue key, URL, or lesson ID identifying the original material. */
	reference: text,
	/** Retained material and its digest, so a mutable URL/path alone is insufficient. */
	snapshotPath: text,
	contentHash: text,
});

const stepSchema = z.strictObject({
	reviewSource: z.strictObject({ attemptId: text, findingIds: z.array(text).min(1) }).optional(),
	todoId: text.optional(),
	dev: devSchema.optional(),
	todoToken: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.optional(),
	id: z.number().int().positive(),
	title: text,
	description: text,
	acceptanceIds: z.array(text).optional(),
	expectedFiles: z.array(text).min(1),
	verifyCommands: z.array(text),
	commitMessage: text,
});

const briefBase = runIdentitySchema.extend({
	...planTraceFields,
	briefVersion: z.literal(CONTRACT_VERSION),
	summary: text,
	spec: taskSpecSchema.optional(),
	classification: classificationSchema.optional(),
	acceptanceCriteria: z.array(text),
	acceptanceTrace: z
		.array(
			z.strictObject({
				id: text,
				text,
				verificationMethods: z.array(evidenceKind).min(1).optional(),
				stepIds: z.array(z.number().int().positive()),
				activeRequirements: z.array(z.strictObject({ id: text, decision: text, source: text })).optional(),
				sharedImpactIds: z.array(text).optional(),
			})
		)
		.optional(),
	contextPath: text,
	/** Destination for the role result; the dispatch envelope carries the brief path. */
	reportPath: text,
	repository: z.strictObject({
		root: text,
		baseSha: text,
		headSha: text,
	}),
	diffRange: text,
	rules: z.array(z.strictObject({ sourceId: text, content: text.optional(), required: z.boolean() })),
	lessons: z.array(
		z.strictObject({
			id: text,
			sourceId: text,
			text,
			scope: text,
			version: z.number().int().positive().optional(),
			reason: text.optional(),
		})
	),
	memory: z
		.strictObject({
			policy: text,
			role: roleSchema,
			profile: z.enum(['quick', 'standard', 'complex']),
			indexed: z.boolean(),
			max: z.strictObject({ items: z.number(), tokens: z.number() }),
			used: z.number(),
			count: z.number(),
			omitted: z.record(z.string(), z.number()),
		})
		.optional(),
	decisions: z.array(
		z.strictObject({ question: text, answer: text, source: z.enum(['user', 'lead']), sourceId: text })
	),
	notes: z.array(text),
	/** Structured handoff summaries, never an entire agent conversation. */
	handoff: z.array(z.strictObject({ from: roleSchema, sourceId: text, summary: text })),
	reviewContext: z.strictObject({
		contextVersion: text,
		issueVersion: text,
		reviewerSessionId: text.optional(),
		previousReviewPath: text.optional(),
		previousReviewAttemptId: text.optional(),
	}),
	contextSources: z.array(contextSourceSchema),
});

/** Versioned portable contract; legacy Markdown briefs are not silently converted. */
export const briefSchema = z
	.discriminatedUnion('role', [
		briefBase.extend({ role: z.literal('lead'), step: z.null(), steps: z.array(stepSchema) }),
		briefBase.extend({ role: z.literal('coding'), step: stepSchema }),
		briefBase.extend({
			role: z.literal('plan-review'),
			step: z.null(),
			steps: z.array(stepSchema).min(1),
			planPath: text,
			checkReportPath: text.optional(),
		}),
		briefBase.extend({
			role: z.literal('branch-review'),
			step: z.null(),
			steps: z.array(stepSchema).min(1),
			/** Task base for a first review; the last passing review's head for an incremental one. */
			reviewBaseSha: text,
		}),
		briefBase.extend({ role: z.literal('verify'), step: z.null(), commands: z.array(text).min(1) }),
	])
	.superRefine((brief, ctx) => {
		const ids = new Set<string>();
		for (const [index, source] of brief.contextSources.entries()) {
			if (ids.has(source.id)) {
				ctx.addIssue({ code: 'custom', path: ['contextSources', index, 'id'], message: 'Duplicate source ID' });
			}
			ids.add(source.id);
		}
		for (const section of ['rules', 'lessons', 'decisions', 'handoff'] as const) {
			for (const [index, item] of brief[section].entries()) {
				if (!ids.has(item.sourceId)) {
					ctx.addIssue({
						code: 'custom',
						path: [section, index, 'sourceId'],
						message: 'Source is missing from contextSources',
					});
				}
			}
		}
	});

export type WorkflowRole = z.infer<typeof roleSchema>;
export type RoleBrief = z.infer<typeof briefSchema>;
export type ContextSource = z.infer<typeof contextSourceSchema>;
