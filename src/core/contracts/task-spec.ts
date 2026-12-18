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

export function renderSpec(spec?: TaskSpec, locale: 'en' | 'zh-CN' = 'en') {
	const zh = locale === 'zh-CN';
	if (!spec) return '';
	return (
		[
			zh ? '## 需求规格' : '## Task specification',
			spec.objective,
			...spec.currentBehavior.map((x) => (zh ? '- 现状：' : '- Current: ') + x),
			...spec.expectedBehavior.map((x) => (zh ? '- 预期：' : '- Expected: ') + x),
			...spec.inScope.map((x) => (zh ? '- 范围内：' : '- In scope: ') + x),
			...spec.outOfScope.map((x) => (zh ? '- 范围外：' : '- Excluded: ') + x),
			...spec.constraints.map((x) => (zh ? '- 约束：' : '- Constraint: ') + x),
			...spec.openQuestions.map(
				(q) =>
					(zh ? '- 待确认建议：' : '- Advisory: ') +
					q.question +
					(q.recommendation ? ' — ' + q.recommendation : '')
			),
		].join('\n') + '\n'
	);
}
