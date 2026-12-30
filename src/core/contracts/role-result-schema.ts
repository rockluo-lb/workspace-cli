import { z } from 'zod';
import { draftSchema } from '../../contracts/knowledge.js';
import { runIdentitySchema } from './brief-schema.js';
import { deviationsSchema, evidenceKind } from './task-spec.js';

const text = z.string().trim().min(1);
/** Workers return command and exit code; output is optional because the CLI retains it in checks-*.json. */
const commandSchema = z.strictObject({
	command: text,
	code: z.number().int(),
	stdout: z.string().optional(),
	stderr: z.string().optional(),
});
const resultBase = runIdentitySchema.extend({
	sessionId: text,
	deviations: deviationsSchema,
	briefHash: text,
	reportPath: text,
	openQuestions: z.array(text),
});

const evidenceSchema = z.strictObject({ reference: text, observation: text, kind: evidenceKind.optional() });
const outcomeFields = { id: text, reason: text.optional(), evidence: z.array(evidenceSchema).optional() };
const reviewAcceptance = z
	.array(
		z.strictObject({
			...outcomeFields,
			status: z.enum(['covered', 'failed', 'blocked', 'not-covered']),
		})
	)
	.optional();
const verifyAcceptance = z
	.array(
		z.strictObject({
			...outcomeFields,
			reusableMethod: draftSchema
				.pick({ title: true, scenario: true, rule: true, comparison: true, boundary: true, verification: true })
				.optional()
				.catch(undefined),
			status: z.enum(['passed', 'failed', 'blocked', 'not-covered']),
		})
	)
	.optional();
const findingFields = { problem: text, suggestedChange: text };
const reviewFields = {
	acceptance: reviewAcceptance,
	verdict: z.enum(['pass', 'fail', 'blocked']),
	resolvedFindingIds: z.array(text).optional(),
};

/** The portable workflow additionally checks recorded identity, artifacts and repository state. */
export const roleResultSchema = z
	.discriminatedUnion('role', [
		resultBase.extend({
			role: z.literal('lead'),
			verdict: z.enum(['handoff', 'blocked', 'complete']),
			nextRole: z.enum(['coding', 'plan-review', 'branch-review', 'verify']).nullable(),
			artifactPaths: z.array(text),
		}),
		resultBase.extend({
			role: z.literal('coding'),
			step: z.number().int().positive(),
			verdict: z.enum(['pass', 'fail', 'blocked']),
			changedFiles: z.array(text),
			checks: z.array(commandSchema),
			handoffPath: text,
		}),
		resultBase.extend({
			role: z.literal('plan-review'),
			...reviewFields,
			findings: z.array(z.strictObject({ id: text, ...findingFields })),
		}),
		resultBase.extend({
			role: z.literal('branch-review'),
			...reviewFields,
			checked: z.array(evidenceSchema).optional(),
			unreviewed: z.array(text).optional(),
			baseSha: text,
			headSha: text,
			findings: z.array(
				z.strictObject({
					file: text,
					step: z.number().int().positive(),
					id: text.optional(),
					trigger: text.optional(),
					impact: text.optional(),
					evidence: z.array(evidenceSchema).optional(),
					...findingFields,
				})
			),
		}),
		resultBase.extend({
			role: z.literal('verify'),
			acceptance: verifyAcceptance,
			verdict: z.enum(['pass', 'fail', 'blocked']),
			headSha: text,
			commands: z.array(commandSchema),
			missingCommands: z.array(text),
		}),
	])
	.superRefine((result, ctx) => {
		const reject = (message: string) => ctx.addIssue({ code: 'custom', path: ['verdict'], message });
		if ((result.verdict === 'pass' || result.verdict === 'complete') && result.openQuestions.length > 0) {
			reject('Unresolved questions prevent completion');
		}
		if (result.role === 'lead') {
			if ((result.verdict === 'handoff') !== (result.nextRole !== null)) {
				reject('Only a handoff must identify a next role');
			}
			return;
		}
		if (result.verdict !== 'pass') return;
		if ((result.role === 'branch-review' || result.role === 'plan-review') && result.findings.length > 0) {
			reject('Must-fix findings prevent a passing review');
		}
		if (result.role === 'coding' || result.role === 'verify') {
			const commands = result.role === 'coding' ? result.checks : result.commands;
			if (commands.length === 0 || commands.some((command) => command.code !== 0)) {
				reject('A pass requires executed, successful checks');
			}
		}
		if (result.role === 'verify' && result.missingCommands.length > 0) {
			reject('Missing required commands prevent a passing verification');
		}
	});

export type RoleResult = z.infer<typeof roleResultSchema>;
