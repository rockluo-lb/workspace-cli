import type { Command } from 'commander';
import { realpath } from 'node:fs/promises';
import { z } from 'zod';
import { resolveWorkspaceStateDir } from '../../core/shared/state-paths.js';
import { taskStatuses, type TaskStatus } from '../../core/shared/types.js';
import { JIRA_KEY_PATTERN } from '../../core/shared/validation.js';
import { FileTaskStore } from '../../core/state/task-store.js';
import type { resumeGuide } from '../runtime.js';
import { taskEntry } from '../task-entry.js';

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
	hook_event_name: z.enum(['SessionStart', 'Stop']),
	session_id: z.string().min(1).max(256).regex(/^\S+$/),
	cwd: z.string().min(1),
	source: z.string().optional(),
	agent_id: z.null().optional(),
	stop_hook_active: z.boolean().optional(),
});

async function readEvent() {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		size += chunk.length;
		if (size > 65536) return;
		chunks.push(chunk);
	}
	return eventSchema.parse(JSON.parse(Buffer.concat(chunks).toString()));
}

function stopObservation(stage: ReturnType<typeof resumeGuide>[0]) {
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

async function inspectHook(host: string) {
	if (host !== 'codex' && host !== 'claude') return 'unsupported';
	const event = await readEvent();
	const root = process.cwd();
	if (!event || (await realpath(event.cwd)) !== root) return 'unrelated';
	if (event.hook_event_name === 'SessionStart' && !['startup', 'resume', 'compact'].includes(event.source ?? ''))
		return 'unsupported';
	if (event.hook_event_name === 'Stop' && event.stop_hook_active !== false)
		return event.stop_hook_active ? 'already-continued' : 'missing-guard';
	const store = new FileTaskStore(resolveWorkspaceStateDir(root));
	let match;
	for (const key of await store.listTaskKeys()) {
		if (!JIRA_KEY_PATTERN.test(key)) continue;
		const p = await store.loadProgress(key);
		if (!p || p.portable?.leadSessionId !== event.session_id || p.status === 'aborted') continue;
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
	if (!match) return 'unrelated';
	const { createQueryApp } = await import('../../core/create-app.js');
	const app = await createQueryApp(root);
	const key = match.jiraKey;
	const result = await app.orchestrator.resumeTask(key, app.orchestrator.portable.receiptReader(key));
	const current = await taskEntry(app, match.jiraKey);
	if (
		!current ||
		current.runId !== match.runId ||
		current.portable?.runId !== match.runId ||
		current.requirementsHash !== match.requirementsHash ||
		current.currentStep !== match.currentStep ||
		result.status !== match.status ||
		current.portable?.leadSessionId !== event.session_id ||
		current.targetRoot !== root ||
		current.status !== match.status
	)
		return 'changed';
	if (result.actionKind === 'pr') return 'complete';
	const { resumeGuide } = await import('../runtime.js');
	const [stage] = resumeGuide(result);
	if (event.hook_event_name === 'Stop') return stopObservation(stage);
	const step = Number.isSafeInteger(current.currentStep) ? ' · 第 ' + current.currentStep + ' 步' : '';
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
		phases[current.status] +
		step +
		' · ' +
		hint +
		'。Run vibe resume ' +
		key +
		' --json before acting. Respect the current user request. Do not repeat a recorded decision or dispatch.';
	if (additionalContext.length > 600) return 'oversized';
	console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
	return 'matched';
}

export function registerHooksCommand(program: Command) {
	program
		.command('hooks')
		.description('Optional host lifecycle integration')
		.command('run <host>')
		.description('Read one Codex or Claude Code hook event from stdin')
		.option('--diagnose', 'Print only a diagnostic code to stderr')
		.action(async (host: string, options: { diagnose?: boolean }) => {
			// Never hold a host session open for missing stdin or slow task storage.
			const deadline = setTimeout(() => process.exit(0), 2000);
			const code = await inspectHook(host).catch(() => 'unavailable');
			clearTimeout(deadline);
			if (options.diagnose) console.error(code);
		});
}
