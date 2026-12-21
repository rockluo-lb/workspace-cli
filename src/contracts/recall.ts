import { z } from 'zod';

const roleSchema = z.enum(['lead', 'coding', 'plan-review', 'branch-review', 'verify']);
const profileSchema = z.enum(['quick', 'standard', 'complex']);

export const recallRequest = z.strictObject({
	query: z.string().trim().min(1).max(600),
	role: roleSchema,
	profile: profileSchema,
	files: z.array(z.string().trim().min(1).max(240)).max(12),
});
export type RecallRequest = z.infer<typeof recallRequest>;
export const recallResult = z.object({
	selected: z.array(
		z.object({ id: z.string(), scope: z.string(), version: z.number(), reason: z.string(), text: z.string() })
	),
	summary: z.object({
		role: roleSchema,
		profile: profileSchema,
		policy: z.string(),
		indexed: z.boolean(),
		used: z.number(),
		count: z.number(),
		max: z.object({ items: z.number(), tokens: z.number() }),
		omitted: z.record(z.string(), z.number()),
	}),
});
