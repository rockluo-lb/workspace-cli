import { z } from 'zod';
import { documentPath, knowledgeEdit } from './knowledge.js';
import { choices, proposal } from './preferences.js';

const version = {
	workspace: z.union([z.string().regex(/^[a-f0-9]{12}$/), z.literal('user')]),
	revision: z.string().regex(/^[a-f0-9]{64}$/),
};

export const memoryDecision = z.discriminatedUnion('type', [
	z.strictObject({
		type: z.literal('editKnowledge'),
		revision: version.revision,
		workspace: z.string().regex(/^[a-f0-9]{12}$/),
		fields: knowledgeEdit,
	}),
	z.strictObject({
		type: z.literal('applyKnowledge'),
		revision: version.revision,
		workspace: z.string().regex(/^[a-f0-9]{12}$/),
		target: documentPath,
	}),
	z.strictObject({
		type: z.literal('addLesson'),
		workspace: z.literal('user'),
		text: z.string().trim().min(1).max(500),
	}),
	z.strictObject({
		type: z.literal('addPreference'),
		workspace: z.literal('user'),
		topic: proposal.shape.topic,
		value: proposal.shape.value.min(1),
	}),
	z.strictObject({
		...version,
		type: z.literal('lesson'),
		id: z.string().min(1),
		status: z.enum(['approved', 'rejected']),
	}),
	z.strictObject({
		...version,
		type: z.literal('correction'),
		action: z.enum(['accept', 'reject', 'undo', 'restore']),
	}),
	z.strictObject({ ...version, type: z.literal('preference'), choice: choices }),
	z.strictObject({ ...version, type: z.literal('undoPreference') }),
]);
export type MemoryDecision = z.infer<typeof memoryDecision>;
