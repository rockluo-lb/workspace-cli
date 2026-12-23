import { z } from 'zod';
const count = z.number().int().nonnegative();
const counts = z.object({ approved: count, pending: count, rejected: count });
export const palaceSchema = z.object({
	guidance: z
		.object({
			updatedAt: z.string(),
			sources: z.array(
				z.object({ file: z.string(), description: z.string().optional(), kind: z.enum(['rule', 'skill']) })
			),
		})
		.optional(),
	workspace: z.string(),
	projectId: z.string(),
	source: z.literal('local'),
	mode: z.enum(['unbound', 'changed', 'bound', 'staged', 'active', 'rollback']),
	driver: z.boolean(),
	stale: z.boolean(),
	fts: z.boolean(),
	revision: z.string().regex(/^[a-f0-9]{64}$/),
	scan: z.object({
		total: count,
		eligible: counts,
		global: count,
		missingScope: count,
		other: count,
		invalid: count,
	}),
	user: counts,
	project: counts,
	sample: z.array(
		z.object({
			id: z.string(),
			kind: z.string(),
			status: z.enum(['approved', 'pending', 'rejected']),
			text: z.string(),
			sources: count,
		})
	),
});
export type PalaceView = z.infer<typeof palaceSchema>;
export const operationSchema = z.enum(['bind', 'migrate', 'enable', 'rollback']);
export type PalaceOperation = z.infer<typeof operationSchema>;
