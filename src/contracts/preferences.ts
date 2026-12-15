import { z } from 'zod';
export const role = z.enum(['all', 'lead', 'coding', 'plan-review', 'branch-review', 'verify']);
export const choices = z.enum(['once', 'project', 'user', 'keep', 'defer']);
export const proposal = z.strictObject({
	topic: z
		.string()
		.trim()
		.toLowerCase()
		.regex(/^[a-z][a-z0-9._-]{0,79}$/),
	value: z.string().trim().max(500),
	role: role.default('all'),
	source: z
		.string()
		.trim()
		.regex(/^[\p{L}\p{N}_.:-]{1,96}$/u),
	task: z
		.string()
		.regex(/^[A-Z][A-Z0-9]+-\d+$/)
		.optional(),
});
const item = z.object({
	id: z.string(),
	topic: z.string(),
	role,
	value: z.string(),
	version: z.number(),
	sources: z.array(z.string()),
	time: z.string(),
});
export const preferencesSchema = z.object({
	pending: z.array(
		item.extend({
			previous: z.array(item.extend({ scope: z.enum(['user', 'project']) })),
			revision: z.string(),
			deferred: z.boolean(),
			task: z.string().optional(),
			strict: z.boolean(),
			conflict: z.boolean(),
			options: z.array(choices),
		})
	),
	history: z.array(
		item.extend({
			scope: z.enum(['user', 'project']),
			current: z.boolean(),
			undo: z.string().optional(),
			archived: z.boolean(),
		})
	),
	decisions: z.array(
		z.object({
			id: z.string(),
			choice: z.string(),
			time: z.string(),
			topic: z.string(),
			task: z.string().optional(),
		})
	),
});
export type Preferences = z.infer<typeof preferencesSchema>;
