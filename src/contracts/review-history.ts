import { z } from 'zod';
const text = z.string();
const number = z.number().int().positive();
const round = z.object({
	attemptId: text,
	at: text,
	verdict: z.enum(['pass', 'fail', 'blocked']),
	current: z.boolean().optional(),
	questions: z.array(text),
	unreviewed: z.array(text),
});
const finding = z.object({
	key: text,
	id: text.optional(),
	problem: text,
	suggestedChange: text,
	step: number.optional(),
	file: text.optional(),
	trigger: text.optional(),
	impact: text.optional(),
	evidence: z.array(z.object({ kind: text.optional(), reference: text, observation: text })).optional(),
	rounds: z.array(number),
	resolvedIn: number.optional(),
	state: z.enum(['open', 'unknown', 'resolved']),
	repairSteps: z.array(number),
	inferredFromReview: z.boolean().optional(),
	fixIds: z.array(text),
});
export const reviewHistory = z.array(
	z.object({
		role: z.enum(['plan-review', 'branch-review']),
		rounds: z.array(round),
		findings: z.array(finding),
	})
);
export type ReviewStage = z.infer<typeof reviewHistory>[number];
export type ReviewFinding = ReviewStage['findings'][number];
