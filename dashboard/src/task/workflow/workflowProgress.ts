import type { Task } from '../../../../src/contracts/dashboard';
import { agentState, isActiveDispatch } from '../../../../src/contracts/task-activity';
import { label } from '../../shared/taskLabels';

export const stages = ['需求分析', '方案规划', '计划评审', '编码开发', '分支评审', '最终验证', '交付'] as const;
export const roles = new Map([
	['plan-review', 2],
	['coding', 3],
	['repair', 3],
	['branch-review', 4],
	['verify', 5],
]);
function locate(task: Task) {
	if (task.pendingDecision) return task.pendingDecision.stage === 'requirement' ? 0 : 1;
	if (task.displayStatus === 'Ready') return 6;
	if (task.role && roles.has(task.role)) return roles.get(task.role)!;
	if (task.displayStatus === 'Blocked' || task.status === 'aborted') {
		const last = task.attempts.find((a) => a.current !== false);
		if (last && roles.has(last.role)) return roles.get(last.role)!;
	}
	if (task.actionKind === 'review') return 2;
	if (task.actionKind === 'revise') return 1;
	if (task.actionKind && roles.has(task.actionKind)) return roles.get(task.actionKind)!;
	if (task.status === 'initialized') return 0;
	if (!task.plan || task.status === 'context_ready') return 1;
	if (task.status === 'planned' || task.status === 'reviewing') return 2;
	if (task.status === 'verifying' || task.status === 'pr_ready') return 5;
	if (task.status === 'code_review' || (task.steps.total > 0 && task.steps.committed === task.steps.total)) return 4;
	return 3;
}

const stageLabels = {
	sync: '同步中',
	stopped: '已终止',
	decision: '待人工确认',
	blocked: '受阻',
	failed: '未通过',
	ready: '可交付',
	running: '执行中',
	waiting: '待推进',
	done: '已完成',
	future: '未开始',
};

export type WorkflowProgress = ReturnType<typeof workflowProgress>;
export function workflowProgress(task: Task, syncing: boolean, now: number) {
	const index = locate(task);
	const active = task.attempts.find((a) => a.role === task.role && isActiveDispatch(a));
	const last = task.attempts[0];
	function status() {
		if (syncing) return 'sync';
		if (task.status === 'aborted') return 'stopped';
		if (task.pendingDecision) return 'decision';
		if (task.displayStatus === 'Blocked')
			return last?.current !== false && last?.verdict === 'fail' ? 'failed' : 'blocked';
		if (index === 6) return 'ready';
		return active ? 'running' : 'waiting';
	}
	const state = status();
	const decision = state === 'decision' && task.pendingDecision;
	const blocked = state === 'failed' || state === 'blocked';
	const reason =
		blocked &&
		((index === 5 &&
			task.matrix.find((row) => ['blocked', 'failed'].includes(row.verification?.status ?? ''))?.verification
				?.reason) ||
			task.blocker);

	const workerState = active && agentState(active, now);
	const labels = { ...stageLabels, running: workerState ? label(workerState) : stageLabels.running };

	const open = task.plan?.steps.filter((step) => step.status !== 'committed') ?? [];
	const step =
		index === 3 ? (open.find((step) => step.id === (active?.step ?? task.currentStep)) ?? open[0]) : undefined;

	return { index, state, active, step, decision, blocked, reason, workerState, labels } as const;
}

// Attempts are newest first. A failed result alone does not prove work resumed.
export function returnsFor(task: Task) {
	const returns = [];
	for (const [i, a] of task.attempts.entries()) {
		if (a.verdict !== 'fail' || !a.acceptedAt) continue;
		const from = roles.get(a.role);
		if (!from || from === 3) continue;
		const next = task.attempts[i - 1];
		const to = from === 2 ? 1 : 3;
		if (
			next?.role !== (to === 1 ? 'plan-review' : 'coding') ||
			!next.dispatchedAt ||
			next.dispatchedAt < a.acceptedAt
		)
			continue;
		returns.push({ from, to, id: a.id, note: a.notes[0] });
	}
	return returns;
}

export type RepairStep = NonNullable<Task['plan']>['steps'][number];

export function repairStatus(task: Task, step: RepairStep) {
	if (task.status === 'aborted') return '已终止';

	if (step.status !== 'committed') {
		if (task.pendingDecision) return '待确认';
		if (task.actionKind === 'plan-review' || task.role === 'plan-review') return '待计划评审';
		if (
			task.attempts.some(
				(a) =>
					a.active &&
					a.dispatchedAt &&
					a.role === 'coding' &&
					a.step === step.id &&
					!a.stoppedAt &&
					!a.acceptedAt
			)
		)
			return '修复中';
		if (step.status === 'failed') return '修复失败';
		if (task.currentStep === step.id && task.displayStatus === 'Blocked') return '修复受阻';
		if (step.status !== 'pending') return '待提交';
		return '待修复';
	}
	if (task.steps.committed !== task.steps.total) return '已提交';
	if (task.role === 'branch-review') return '复审中';
	const review = task.attempts.find((a) => a.role === 'branch-review' && a.current);
	if (review?.verdict === 'fail') return '分支复审未通过';
	if (review?.verdict === 'blocked') return '复审受阻';
	if (task.role === 'verify') return '验证中';
	const rows = task.matrix.filter((row) => row.stepIds.includes(step.id));
	if (rows.some((r) => r.verification?.status === 'failed')) return '验收未通过';
	if (rows.some((r) => r.verification?.status === 'blocked')) return '验收受阻';
	if (rows.length && rows.every((r) => r.verification?.status === 'passed')) return '验收通过';
	if (review?.verdict === 'pass') return task.displayStatus === 'Ready' ? '任务可交付' : '待验证';
	return '待复审';
}

export function repairCriteria(task: Task, step: RepairStep) {
	return task.matrix.flatMap((row, i) => (row.stepIds.includes(step.id) ? ['AC' + (i + 1)] : []));
}

export function localFixStatus(task: Task, fix: NonNullable<Task['fixes']>[number]) {
	if (fix.sha) return '已提交';
	if (task.status === 'aborted') return '已终止';
	if (fix.checks?.some((c) => c.code !== 0)) return '检查失败';
	return task.fixes?.find((f) => !f.sha)?.id === fix.id ? '待完成' : '排队中';
}
