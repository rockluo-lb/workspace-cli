import { z } from 'zod';
import { keySchema } from './task-activity.js';

export const hostConnect = z.strictObject({ key: keySchema });
export const hostCommand = z.strictObject({
	writer: z.uuid(),
	version: z.number().int().nonnegative(),
	action: z.discriminatedUnion('type', [
		z.strictObject({ type: z.literal('message'), text: z.string().trim().min(1).max(3000) }),
		z.strictObject({ type: z.literal('approve'), requestId: z.uuid(), reply: z.string().max(120) }),
		z.strictObject({ type: z.literal('interrupt'), turnId: z.string().min(1) }),
		z.strictObject({ type: z.literal('disconnect') }),
	]),
});
export type HostCommand = z.infer<typeof hostCommand>;
export type HostView = {
	key: string;
	runId?: string;
	writer: string;
	version: number;
	phase: 'idle' | 'starting' | 'running' | 'stopping' | 'closed';
	turnId?: string;
	messages: { role: 'user' | 'lead' | 'notice'; text: string }[];
	approval?: {
		requestId: string;
		question: string;
		reply: string;
		summary: string;
		reasons: string[];
		expires: number;
	};
};
