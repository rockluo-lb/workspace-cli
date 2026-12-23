import { z } from 'zod';
import { devSchema } from '../../contracts/dev.js';
import { AppError } from '../shared/errors.js';

const text = z.string().trim().min(1);
export const evidenceKind = z.enum(['static', 'unit', 'integration', 'browser', 'api', 'network', 'visual', 'manual']);
export type EvidenceKind = z.infer<typeof evidenceKind>;
export const deviationsSchema = z
	.array(
		z.strictObject({
			id: text,
			dev: devSchema.optional(),
			priority: z.enum(['blocking', 'important', 'advisory']).optional(),
			kind: z.enum(['implementation', 'design-gap']).optional(),
			expected: text,
			observed: text,
			disposition: text,
			source: text.optional(),
			evidence: text.optional(),
		})
	)
	.optional();
export type Deviation = NonNullable<z.infer<typeof deviationsSchema>>[number];
export const taskSpecSchema = z.strictObject({
	objective: text,
	reuse: z
		.array(
			z.strictObject({
				need: text,
				component: text,
				strategy: z.enum(['reuse', 'compose', 'extend', 'create']),
				reason: text,
			})
		)
		.optional(),
	deviations: deviationsSchema,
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
			...(spec.reuse ?? []).map(
				(r) =>
					'- 组件复用 · ' +
					r.need +
					' · ' +
					r.component +
					' · ' +
					{ reuse: '直接复用', compose: '组合复用', extend: '扩展', create: '新增' }[r.strategy] +
					' · ' +
					r.reason
			),
			...(spec.deviations ?? []).map(
				(d) =>
					'- ' +
					d.id +
					' · ' +
					(d.kind === 'design-gap' ? '设计稿缺失' : '实现偏差') +
					' · 预期：' +
					d.expected +
					' · 实际：' +
					d.observed +
					' · 处理建议：' +
					d.disposition
			),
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
