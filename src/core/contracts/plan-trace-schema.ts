import { z } from 'zod';

const text = z.string().trim().min(1);
const id = z
	.string()
	.trim()
	.regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
const link = {
	id,
	acceptanceIds: z.array(text).min(1),
	stepIds: z.array(z.number().int().positive()).min(1),
};

export const requirementRevisionSchema = z.strictObject({
	...link,
	decision: text,
	rationale: text,
	source: text,
	supersedes: id.optional(),
});

export const sharedImpactSchema = z.strictObject({
	...link,
	interface: text,
	owner: text,
	affectedCallers: z.array(text).min(1),
	compatibility: text,
	checks: z.array(text).min(1),
	rollback: text,
});

export const planTraceFields = {
	requirementRevisions: z.array(requirementRevisionSchema).optional(),
	sharedImpacts: z.array(sharedImpactSchema).optional(),
};
