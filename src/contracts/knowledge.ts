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
	excerptLines: z.number().int().min(1).max(20).optional(),
	published: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.optional(),
});
export type KnowledgeMeta = z.infer<typeof knowledgeMeta>;
export const draftSchema = knowledgeMeta.omit({ published: true, excerptLines: true }).extend({
	rule: line.max(600),
	sources: z
		.array(z.string().regex(/^[a-f0-9]{12}$/))
		.min(1)
		.max(30),
});
export type KnowledgeDraft = z.infer<typeof draftSchema>;
