import { z } from 'zod';
import { AppError } from '../shared/errors.js';

const text = z.string().trim().min(1);
export const evidenceKind = z.enum(['static', 'unit', 'integration', 'browser', 'api', 'network', 'visual', 'manual']);
export type EvidenceKind = z.infer<typeof evidenceKind>;
export const taskSpecSchema = z.strictObject({
	objective: text,
	verificationMethods: z.record(text, z.array(evidenceKind).min(1)).optional(),
	currentBehavior: z.array(text).default([]),
	expectedBehavior: z.array(text).default([]),
	inScope: z.array(text).default([]),
	outOfScope: z.array(text).default([]),
	constraints: z.array(text).default([]),
	openQuestions: z
		.array(
			z.strictObject({
				question: text,
				severity: z.enum(['blocking', 'advisory']),
				recommendation: text.optional(),
			})
		)
		.default([]),
});
export type TaskSpec = z.output<typeof taskSpecSchema>;

export function resolveSpec(input: z.input<typeof taskSpecSchema>) {
	const spec = taskSpecSchema.parse(input);
	const blockers = spec.openQuestions.filter((q) => q.severity === 'blocking');
	if (blockers.length)
		throw new AppError(
			'PLAN_INVALID',
			'Resolve blocking questions, record decisions and resubmit the plan:\n' +
				blockers.map((q) => q.question + (q.recommendation ? ' — ' + q.recommendation : '')).join('\n')
		);
	return spec;
}

export function renderSpec(spec?: TaskSpec) {
	if (!spec) return '';
	return (
		[
			'## Task specification',
			spec.objective,
			...spec.currentBehavior.map((x) => '- Current: ' + x),
			...spec.expectedBehavior.map((x) => '- Expected: ' + x),
			...spec.inScope.map((x) => '- In scope: ' + x),
			...spec.outOfScope.map((x) => '- Excluded: ' + x),
			...spec.constraints.map((x) => '- Constraint: ' + x),
			...spec.openQuestions.map(
				(q) => '- Advisory: ' + q.question + (q.recommendation ? ' — ' + q.recommendation : '')
			),
		].join('\n') + '\n'
	);
}
