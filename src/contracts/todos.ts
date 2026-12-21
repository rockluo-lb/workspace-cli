import { z } from 'zod';

// Keep archived TODOs compatible with task-spec deviations without importing core.
const text = z.string().trim().min(1);
export const todoToken = z.string().regex(/^[a-f0-9]{64}$/);
export const todoSchema = z.strictObject({
	id: text,
	dev: z
		.string()
		.regex(/^(infra|business)(:[a-zA-Z0-9_-]{1,48})?$/)
		.optional(),
	priority: z.enum(['blocking', 'important', 'advisory']).optional(),
	kind: z.enum(['design-gap', 'implementation']),
	expected: text,
	observed: text,
	disposition: text,
	source: text.optional(),
	evidence: text.optional(),
	token: todoToken,
	stage: z.string(),
	completion: z
		.strictObject({ at: z.iso.datetime(), by: z.enum(['host', 'human']), note: z.string().trim().min(1).max(1000) })
		.optional(),
	historical: z.boolean().optional(),
});
export type Todo = z.infer<typeof todoSchema>;
