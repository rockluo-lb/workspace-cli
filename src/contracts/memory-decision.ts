import { z } from 'zod';
import { choices } from './preferences.js';

const version = {
	workspace: z.string().regex(/^[a-f0-9]{12}$/),
	revision: z.string().regex(/^[a-f0-9]{64}$/),
};

export const memoryDecision = z.discriminatedUnion('type', [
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
