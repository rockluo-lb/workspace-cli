import { z } from 'zod';
import { deviationsSchema } from '../core/contracts/task-spec.js';

export const todoToken = z.string().regex(/^[a-f0-9]{64}$/);
export const todoSchema = deviationsSchema.unwrap().element.extend({
	token: todoToken,
	stage: z.string(),
	kind: z.enum(['design-gap', 'implementation']),
	completion: z
		.strictObject({ at: z.iso.datetime(), by: z.enum(['host', 'human']), note: z.string().trim().min(1).max(1000) })
		.optional(),
	historical: z.boolean().optional(),
});
export type Todo = z.infer<typeof todoSchema>;
