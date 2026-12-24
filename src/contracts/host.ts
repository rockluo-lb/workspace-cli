import { z } from 'zod';
import { keySchema } from './task-activity.js';

export const hostConnect = z.strictObject({
	key: keySchema,
	takeover: z
		.strictObject({
			runId: z.string().min(1).max(128),
			workspace: z.string().regex(/^[a-f0-9]{12}$/),
			stopped: z.literal(true),
		})
		.optional(),
});
export const hostCommand = z.strictObject({
	writer: z.uuid(),
	version: z.number().int().nonnegative(),
	action: z.discriminatedUnion('type', [
		z.strictObject({
			type: z.literal('answer'),
			requestId: z.uuid(),
			answers: z.array(z.string().trim().min(1).max(600)).min(1).max(5),
		}),
		z.strictObject({ type: z.literal('permission'), requestId: z.uuid(), allow: z.boolean() }),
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
	activity: { label: string; at: number; status: '运行中' | '已结束' | '失败' | '已拒绝' | '已停止' }[];
	messages: { role: 'user' | 'lead' | 'notice'; text: string }[];
	request?:
		| {
				type: 'question';
				requestId: string;
				questions: { question: string; options?: { label: string; description: string }[] | null }[];
		  }
		| { type: 'permission'; requestId: string; command: string; cwd: string };
	approval?: {
		requestId: string;
		question: string;
		reply: string;
		summary: string;
		reasons: string[];
		expires: number;
	};
};
