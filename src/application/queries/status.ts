import type { TaskAttempt, TaskPhase } from '../../contracts/task-activity.js';
import type { Todo } from '../../contracts/todos.js';
import type { ProgressState, TaskStatus } from '../../core/shared/types.js';
import { todoBlocker } from '../../core/state/todos.js';
import type { acceptanceDetails } from './acceptance.js';
import type { Activity, QueryApp } from './activity.js';

const phases: Record<TaskStatus, TaskPhase> = {
	initialized: 'Planning',
	context_ready: 'Planning',
	planned: 'Reviewing',
	reviewing: 'Reviewing',
	plan_approved: 'Developing',
	coding: 'Developing',
	code_review: 'Reviewing',
	verifying: 'Verifying',
	pr_ready: 'Ready',
	failed: 'Blocked',
	aborted: 'Aborted',
};

function latestFailure(attempts: TaskAttempt[], p: ProgressState) {
	const last = attempts[0];
	return last &&
		last.current !== false &&
		['blocked', 'fail'].includes(last.verdict ?? '') &&
		last.acceptedAt &&
		last.acceptedAt >= (p.statusHistory?.at(-1)?.at ?? '')
		? last
		: undefined;
}
function developmentPhase({ p, role, complete }: Activity, action?: string): TaskPhase {
	if (p.portable && !role && complete) {
		if (action === 'branch-review' || action === 'plan-review') return 'Reviewing';
		if (action === 'verify') return 'Verifying';
	}
	return 'Developing';
}
async function deliveryReady(
	portable: QueryApp['orchestrator']['portable'],
	{ key, p, plan, complete, receipts, trace }: Activity,
	acceptance: ReturnType<typeof acceptanceDetails>['acceptance']
) {
	const idle = await portable.ensureIdle(key).then(
		() => true,
		() => false
	);
	if (!plan || !complete || !idle) return false;
	if (p.portable && (receipts.review?.verdict !== 'pass' || receipts.verification?.verdict !== 'pass')) return false;
	return !trace || (!!acceptance && acceptance.total === acceptance.passed);
}
export async function taskStatus(
	portable: QueryApp['orchestrator']['portable'],
	task: Activity,
	acceptance: ReturnType<typeof acceptanceDetails>['acceptance']
) {
	const { p, pending, role, attempts } = task;
	let displayStatus = phases[p.status];
	let blocker = p.status === 'failed' ? p.lastError || '执行失败，请检查任务日志。' : undefined;
	if (pending) displayStatus = 'Awaiting Decision';
	else if (p.status === 'pr_ready') {
		if (!(await deliveryReady(portable, task, acceptance))) {
			displayStatus = 'Blocked';
			blocker = '交付条件尚未满足，请检查未完成步骤、活跃派发和当前快照的评审及验证回执。';
		}
	} else if (p.status !== 'aborted' && !blocker) {
		if (role?.endsWith('review')) displayStatus = 'Reviewing';
		else if (role === 'verify') displayStatus = 'Verifying';
		else if (!role) {
			const last = p.fixes?.some((f) => !f.sha) ? undefined : latestFailure(attempts, p);
			if (last) {
				displayStatus = 'Blocked';
				blocker = last.notes[0] ?? (last.verdict === 'blocked' ? '当前阶段受阻' : '当前阶段未通过');
			}
		}
	}

	return { displayStatus, blocker };
}
export async function taskGuidance(
	orchestrator: QueryApp['orchestrator'],
	task: Activity,
	acceptance: ReturnType<typeof acceptanceDetails>['acceptance'],
	todos: Todo[] | undefined,
	detail = true
) {
	const { key, p } = task;
	const status = await taskStatus(orchestrator.portable, task, acceptance);
	let { displayStatus } = status;
	if (displayStatus === 'Ready' && task.receipts.needsReview)
		return {
			...status,
			nextAction: '上次验收版本可交付，最新提交需重新进行分支评审。',
			actionKind: 'branch-review',
		};
	if (displayStatus === 'Ready' && task.receipts.recordedOnly)
		return { ...status, nextAction: '切回任务分支 ' + p.branch + ' 后再执行交付操作。', actionKind: undefined };
	const verified = task.receipts.verification;
	if (displayStatus === 'Ready' && p.portable && verified?.role === 'verify') {
		const current = await orchestrator.portable.verificationCurrent(p, verified).catch(() => undefined);
		if (current === undefined)
			return { ...status, actionKind: 'recover', nextAction: '无法核对当前检查要求，请检查项目配置后再交付。' };
		if (!current)
			return {
				...status,
				actionKind: 'verify',
				nextAction: '上次验收已通过，必跑命令已变化，请重新执行最终验证。',
			};
	}
	const blocked = todoBlocker(todos);
	if (displayStatus === 'Ready' && blocked)
		return { ...status, blocker: blocked, actionKind: 'recover', nextAction: blocked };
	if (!detail && displayStatus === 'Ready' && task.files.has('reports/pr.md'))
		return { ...status, nextAction: '查看本地 PR 草稿及验收结果。', actionKind: undefined };
	if (detail && displayStatus === 'Ready' && task.plan && verified?.role === 'verify')
		return { ...status, ...(await orchestrator.portable.draftAction(p, task.plan, verified)) };
	const guidance =
		displayStatus === 'Ready'
			? { actionKind: 'pr', nextAction: 'vibe pr ' + key }
			: await orchestrator.resumeFromState(p, task.plan).catch(() => undefined);
	let nextAction = guidance?.nextAction;
	if (!nextAction || (p.status === 'failed' && !p.portable)) nextAction = 'vibe resume ' + key;
	if (p.status === 'pr_ready' && p.portable && task.complete && !task.pending) {
		const action = task.role ?? guidance?.actionKind;
		if (action === 'branch-review' || action === 'plan-review' || action === 'verify')
			return {
				displayStatus: action === 'verify' ? ('Verifying' as const) : ('Reviewing' as const),
				blocker: undefined,
				nextAction,
				actionKind: guidance?.actionKind,
			};
	}
	if (displayStatus === 'Developing') displayStatus = developmentPhase(task, guidance?.actionKind);
	if (displayStatus === 'Blocked' && guidance?.actionKind === 'pr') nextAction = 'vibe resume ' + key;

	return { displayStatus, blocker: status.blocker, nextAction, actionKind: guidance?.actionKind };
}
