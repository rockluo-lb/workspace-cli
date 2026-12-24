import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { redact } from '../../application/queries/files.js';
import type { HostCommand, HostView } from '../../contracts/host.js';

const text = z.string().trim().min(1).max(1000);
const questions = z
	.array(
		z.object({
			id: text,
			question: text,
			isSecret: z.literal(false),
			options: z
				.array(z.object({ label: text, description: z.string().max(1000) }))
				.max(10)
				.nullish(),
		})
	)
	.min(1)
	.max(5);
const command = z.object({
	kind: z.literal('command').optional(),
	command: z
		.string()
		.min(1)
		.max(3000)
		.regex(/^[^\p{Cc}\p{Cf}]+$/u),
	environmentId: z.null().optional(),
	additionalPermissions: z.null().optional(),
	networkApprovalContext: z.null().optional(),
	availableDecisions: z.array(z.unknown()).nullish(),
});

export function hostRequest(
	method: string,
	params: Record<string, unknown>,
	root: string,
	hideToken: (v: string) => string
) {
	const requestId = randomUUID();
	const safe = (value: string) => hideToken(value) === value && redact(value) === value;
	if (method === 'item/tool/requestUserInput') {
		const parsed = questions.safeParse(params.questions);
		if (
			!parsed.success ||
			parsed.data.some(
				(q) => !safe(q.question) || q.options?.some((o) => !safe(o.label) || !safe(o.description))
			) ||
			new Set(parsed.data.map((q) => q.id)).size !== parsed.data.length
		)
			return;
		return {
			type: 'question' as const,
			requestId,
			questions: parsed.data.map(({ question, options }) => ({ question, options })),
			ids: parsed.data.map((q) => q.id),
		};
	}
	if (method === 'item/commandExecution/requestApproval') {
		const parsed = command.safeParse(params);
		if (
			!parsed.success ||
			params.cwd !== root ||
			!safe(parsed.data.command) ||
			(parsed.data.availableDecisions && !parsed.data.availableDecisions.includes('accept'))
		)
			return;
		return { type: 'permission' as const, requestId, command: parsed.data.command, cwd: root };
	}
}

export function response(request: NonNullable<HostView['request']>, action: HostCommand['action'], ids: string[]) {
	if (action.type === 'answer' && request.type === 'question' && action.answers.length === ids.length)
		return { answers: Object.fromEntries(ids.map((id, i) => [id, { answers: [action.answers[i]] }])) };
	if (action.type === 'permission' && request.type === 'permission')
		return { decision: action.allow ? 'accept' : 'decline' };
}
