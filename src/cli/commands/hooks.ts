import type { Command } from 'commander';
import { realpath } from 'node:fs/promises';
import { z } from 'zod';
import { hostToolSchema } from '../../contracts/host-usage.js';
import { resolveWorkspaceStateDir } from '../../core/shared/state-paths.js';
import { taskStatuses, type ResumeResult, type TaskStatus } from '../../core/shared/types.js';
import { JIRA_KEY_PATTERN } from '../../core/shared/validation.js';
import { identifyTool, reportUsage } from '../../core/state/host-usage.js';
import { FileTaskStore } from '../../core/state/task-store.js';
import { acquireWriteLock } from '../../core/state/write-lock.js';
import type { resumeGuide } from '../runtime.js';
import { taskEntry } from '../task-entry.js';
import { hookMarker, repeatedContext, retryEmptyTurn } from './hook-context.js';

const phases: Record<TaskStatus, string> = {
	initialized: '需求分析',
	context_ready: '方案规划',
	planned: '计划待评审',
	reviewing: '评审中',
	plan_approved: '计划已通过',
	coding: '编码开发',
	code_review: '分支评审',
	verifying: '最终验证',
	pr_ready: '可交付',
	failed: '受阻',
	aborted: '已终止',
};

const eventSchema = z.object({
	hook_event_name: z.enum(['SessionStart', 'Stop', 'PostToolUse', 'UserPromptSubmit']),
	session_id: z.string().min(1).max(256).regex(/^\S+$/),
	cwd: z.string().min(1),
	source: z.string().optional(),
	tool_name: hostToolSchema.shape.name.optional(),
	tool_use_id: z.string().min(1).max(256).regex(/^\S+$/).optional(),
	tool_input: z.unknown().optional(),
	stop_hook_active: z.boolean().optional(),
	turn_id: z.string().min(1).max(256).optional(),
	prompt: z.string().optional(),
	last_assistant_message: z.string().nullable().optional(),
});

async function readEvent() {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		size += chunk.length;
		if (size > 65536) return;
		chunks.push(chunk);
	}
	const input = JSON.parse(Buffer.concat(chunks).toString());
	// Some hosts reuse the parent session ID for worker events.
	if (
		input?.agent_id != null ||
		input?.agent_type != null ||
		input?.agent_transcript_path != null ||
		input?.hook_event_name === 'SubagentStart' ||
		input?.hook_event_name === 'SubagentStop'
	)
		return;
	return eventSchema.parse(input);
}

type HookEvent = z.infer<typeof eventSchema>;
type Stage = ReturnType<typeof resumeGuide>[0];

function stopObservation(stage: Stage) {
	// A pending question cannot tell us whether the host already asked it.
	switch (stage) {
		case 'decision':
		case 'base':
		case 'clarify':
			return 'pending-user';
		case 'wait':
			return 'waiting-worker';
		case 'recover':
			return 'recovery-needed';
		default:
			return 'next-action';
	}
}

function postTool(event: HookEvent) {
	if (!event.tool_name || !event.tool_use_id) return;
	const command = z.object({ command: z.string() }).safeParse(event.tool_input);
	if (
		command.success &&
		/(?:^|[\s/'"])(?:vibe['"]?(?:\s|$)|index\.[jt]s['"]?\s+(?:hooks|usage)\b)/.test(command.data.command)
	)
		return;
	return identifyTool({ name: event.tool_name, input: event.tool_input });
}

async function inspectHook(host: string, retryEmpty: boolean) {
	if (host !== 'codex' && host !== 'claude') return 'unsupported';
	const event = await readEvent();
	if (!event) return;
	const canRetry = retryEmpty && host === 'codex' && !!event.turn_id;
	if (event.hook_event_name === 'UserPromptSubmit' && !canRetry) return;
	const root = process.cwd();
	if ((await realpath(event.cwd)) !== root) return 'unrelated';

	const tool = classifyEvent(host, event);
	if (typeof tool === 'string') return tool;
	const binding = await bindLead(root, event.session_id);
	if (typeof binding === 'string') return binding;
	if (tool) return recordTool(binding, event, tool);
	return resumeHook(binding, event, host, canRetry);
}

function classifyEvent(host: string, event: HookEvent) {
	if (event.hook_event_name === 'SessionStart' && !['startup', 'resume', 'compact'].includes(event.source ?? ''))
		return 'unsupported';
	if (event.hook_event_name === 'Stop' && event.stop_hook_active !== false)
		return event.stop_hook_active ? 'already-continued' : 'missing-guard';
	if (event.hook_event_name === 'PostToolUse') return host === 'codex' ? (postTool(event) ?? 'skipped') : 'skipped';
}

async function findLead(store: FileTaskStore, root: string, sessionId: string) {
	let match;
	for (const key of await store.listTaskKeys()) {
		if (!JIRA_KEY_PATTERN.test(key)) continue;
		const p = await store.loadProgress(key);
		if (!p || p.portable?.leadSessionId !== sessionId || p.status === 'aborted') continue;
		if (match) return 'ambiguous';
		if (
			!p.runId ||
			p.runId !== p.portable.runId ||
			p.targetRoot !== root ||
			p.jiraKey !== key ||
			!taskStatuses.includes(p.status)
		)
			return 'unrelated';
		match = p;
	}
	if (!match?.runId) return 'unrelated';

	return { match, runId: match.runId };
}

async function bindLead(root: string, sessionId: string) {
	const store = new FileTaskStore(resolveWorkspaceStateDir(root));
	const found = await findLead(store, root, sessionId);
	if (typeof found === 'string') return found;
	const { match, runId } = found;
	const { createQueryApp } = await import('../../core/create-app.js');
	const app = await createQueryApp(root);
	const { jiraKey: key } = match;
	async function boundTask() {
		const current = await taskEntry(app, key);
		if (
			current?.runId === runId &&
			current.portable?.runId === runId &&
			current.portable.leadSessionId === sessionId &&
			current.targetRoot === root &&
			current.status !== 'aborted'
		)
			return current;
	}

	return { app, store, match, key, runId, boundTask };
}

type LeadBinding = Exclude<Awaited<ReturnType<typeof bindLead>>, string>;

async function recordTool(
	{ app, key, store, runId, boundTask }: LeadBinding,
	event: HookEvent,
	tool: NonNullable<ReturnType<typeof postTool>>
) {
	const release = await acquireWriteLock(app.stateRoot, key);
	try {
		if (!(await boundTask())) return 'changed';
		await reportUsage(store.taskDir(key), runId, 'codex:' + event.tool_use_id, [tool]);
		return 'usage';
	} finally {
		await release();
	}
}

async function resumeHook(binding: LeadBinding, event: HookEvent, host: string, canRetry: boolean) {
	const { app, key, boundTask, match } = binding;
	const result = await app.orchestrator.resumeTask(key, app.orchestrator.portable.receiptReader(key));
	const current = await boundTask();
	if (
		!current ||
		current.requirementsHash !== match.requirementsHash ||
		current.currentStep !== match.currentStep ||
		result.status !== match.status ||
		current.status !== match.status
	)
		return 'changed';
	if (result.actionKind === 'pr' || result.actionKind === 'delivery') return 'complete';
	const { resumeGuide } = await import('../runtime.js');
	const [stage] = resumeGuide(result);

	if (event.hook_event_name === 'Stop' || event.hook_event_name === 'UserPromptSubmit')
		return observeTurn(binding, event, stage, result, canRetry);
	return sessionContext(binding, event, host, stage);
}

async function observeTurn(
	{ app, key, runId }: LeadBinding,
	event: HookEvent,
	stage: Stage,
	result: ResumeResult,
	canRetry: boolean
) {
	if (canRetry && event.turn_id) {
		const eligible =
			!result.blocker &&
			!result.questions?.length &&
			!result.decision &&
			result.status !== 'failed' &&
			['context', 'advance', 'create', 'resume'].includes(stage);
		const outcome = await retryEmptyTurn(
			await hookMarker(app.stateRoot, event.session_id, runId),
			event.turn_id,
			event,
			key,
			eligible
		);
		if (outcome === 'retry-empty' || event.hook_event_name === 'UserPromptSubmit') return outcome;
	}
	return stopObservation(stage);
}

async function sessionContext({ app, key, runId, match }: LeadBinding, event: HookEvent, host: string, stage: Stage) {
	const step = Number.isSafeInteger(match.currentStep) ? ' · 第 ' + match.currentStep + ' 步' : '';
	const hint = {
		base: '待确认基线',
		decision: '待人工决定',
		clarify: '待澄清',
		wait: '等待子任务',
		recover: '需恢复检查',
		revise: '待调整方案',
		repair: '轻量修复',
		fix: '待修复',
		resume: '复用已分配角色',
		create: '待派发角色',
		context: '核对项目规范',
		advance: '核对下一步',
		stopped: '已停止',
		pending: '待答复',
		delivery: '可交付',
		target: '待确认项目',
		repaired: '修复已完成',
	}[stage];
	const additionalContext =
		key +
		' · ' +
		phases[match.status] +
		step +
		' · ' +
		hint +
		'。Run vibe resume ' +
		key +
		' --json before acting. Respect the current user request. Do not repeat a recorded decision or dispatch.';
	if (additionalContext.length > 600) return 'oversized';
	if (host === 'codex') {
		const repeated = await hookMarker(app.stateRoot, event.session_id, runId)
			.then((marker) => repeatedContext(marker, event.source, additionalContext))
			.catch(() => false);
		if (repeated) return 'unchanged';
	}
	console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
	return 'matched';
}

export function registerHooksCommand(program: Command) {
	program
		.command('hooks')
		.description('Optional host lifecycle integration')
		.command('run <host>')
		.description('Read one Codex or Claude Code hook event from stdin')
		.option('--retry-empty', 'Allow one Codex retry for an explicitly requested task with no final reply')
		.option('--diagnose', 'Print only a diagnostic code to stderr')
		.action(async (host: string, options: { diagnose?: boolean; retryEmpty?: boolean }) => {
			// Never hold a host session open for missing stdin or slow task storage.
			const deadline = setTimeout(() => process.exit(0), 2000);
			const code = await inspectHook(host, !!options.retryEmpty).catch(() => 'unavailable');
			clearTimeout(deadline);
			if (options.diagnose && code) console.error(code);
		});
}
