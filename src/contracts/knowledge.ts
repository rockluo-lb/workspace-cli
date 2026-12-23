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
	category: z.enum(['规范', '业务', '组件', '验证']),
	title: line.max(48),
	scenario: line,
	target: documentPath.optional(),
	comparison: line.max(200),
	published: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.optional(),
});
export type KnowledgeMeta = z.infer<typeof knowledgeMeta>;
export const draftSchema = knowledgeMeta.omit({ published: true }).extend({
	rule: line.max(600),
	sources: z
		.array(z.string().regex(/^[a-f0-9]{12}$/))
		.min(1)
		.max(30),
});
export type KnowledgeDraft = z.infer<typeof draftSchema>;

export const publication = z.strictObject({
	workspace: z.string().regex(/^[a-f0-9]{12}$/),
	revision: z.string().regex(/^[a-f0-9]{64}$/),
	target: documentPath,
	rule: draftSchema.shape.rule,
	confirm: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.optional(),
});
export type Publication = z.infer<typeof publication>;
export const previewSchema = z.object({ token: z.string(), diff: z.string(), warning: z.string().optional() });
