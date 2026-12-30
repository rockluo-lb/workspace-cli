import { z } from 'zod';

const line = z
	.string()
	.trim()
	.min(1)
	.max(120)
	.regex(/^[^\r\n<>]+$/u);
export const documentPath = z
	.string()
	.max(180)
	.regex(/^(?:\.cursor\/rules\/[\w-]+\.mdc|docs\/capabilities\/[\w-]+\.md)$/);
export const knowledgeMeta = z.strictObject({
	strategy: z.enum(['replace', 'append', 'rewrite']).optional(),
	anchor: z
		.string()
		.min(1)
		.max(1000)
		.regex(/^[^\r\n]+$/)
		.optional(),
	documentHash: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.optional(),
	module: z
		.string()
		.min(3)
		.max(80)
		.regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
		.optional(),
	category: z.enum(['规范', '业务', '组件', '验证']),
	title: line.max(48),
	scenario: line,
	target: documentPath.optional(),
	comparison: line.max(200),
	boundary: line.optional(),
	verification: line.max(200).optional(),
	excerptLines: z.number().int().min(1).max(20).optional(),
	published: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.optional(),
});
export type KnowledgeMeta = z.infer<typeof knowledgeMeta>;
export const draftSchema = knowledgeMeta
	.omit({ documentHash: true, published: true, excerptLines: true })
	.required({ boundary: true, verification: true })
	.extend({
		rule: z
			.string()
			.max(600)
			.regex(/^[^\r\n<>]+$/u)
			.refine((value) => !!value.trim()),
		sources: z
			.array(z.string().regex(/^[a-f0-9]{12}$/))
			.min(1)
			.max(30),
	});
export type KnowledgeDraft = z.infer<typeof draftSchema>;

export const knowledgeEdit = draftSchema.pick({
	title: true,
	scenario: true,
	rule: true,
	comparison: true,
	boundary: true,
	verification: true,
});
export type KnowledgeEdit = z.infer<typeof knowledgeEdit>;

export function knowledgeTopic(meta: KnowledgeMeta) {
	return JSON.stringify([meta.module, meta.category, meta.scenario, meta.title]);
}
export function sameKnowledgeTopic(a: KnowledgeMeta, b: KnowledgeMeta) {
	return knowledgeTopic(a) === knowledgeTopic(b);
}
