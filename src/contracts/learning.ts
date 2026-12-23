import { z } from 'zod';
import { knowledgeMeta } from './knowledge.js';
export const learningAction = z.enum([
	'accept',
	'reject',
	'undo',
	'counterexample',
	'restore',
	'track-file',
	'track-dependency',
]);
export const eventSchema = z.object({
	id: z.string(),
	version: z.number(),
	action: z.union([learningAction, z.enum(['finding', 'verified', 'correction', 'distill', 'pause'])]),
	source: z.string(),
	task: z.string(),
	detail: z.string(),
	time: z.string(),
});
export type LearningEvent = z.infer<typeof eventSchema>;
export const learningSchema = z.array(
	z.object({
		id: z.string(),
		knowledge: knowledgeMeta.optional(),
		kind: z.enum(['decision', 'review', 'finding', 'files']),
		status: z.enum(['pending', 'approved', 'rejected']),
		text: z.string(),
		suggestion: z.string().optional(),
		tasks: z.array(z.string()),
		sources: z.array(z.string()),
		verified: z.array(z.string()),
		state: z.enum(['observing', 'pending', 'accepted', 'rejected']),
		distill: z.boolean(),
		blocked: z.array(z.string()),
		paused: z.boolean(),
		history: z.array(eventSchema),
		revision: z.string().regex(/^[0-9a-f]{64}$/),
		actions: z.array(learningAction),
	})
);
export type LearningItem = z.infer<typeof learningSchema>[number];
