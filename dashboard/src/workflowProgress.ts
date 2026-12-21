import type { Task } from '../../src/contracts/dashboard';

export const stages = ['需求分析', '方案规划', '计划评审', '编码开发', '分支评审', '最终验证', '交付'] as const;
const roles = new Map([
	['plan-review', 2],
	['coding', 3],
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
	if (task.actionKind === 'revise') return 1;
	if (task.actionKind && roles.has(task.actionKind)) return roles.get(task.actionKind)!;
	if (task.status === 'initialized') return 0;
	if (!task.plan || task.status === 'context_ready') return 1;
	if (task.status === 'planned' || task.status === 'reviewing') return 2;
	if (task.status === 'verifying' || task.status === 'pr_ready') return 5;
	if (task.status === 'code_review' || (task.steps.total > 0 && task.steps.committed === task.steps.total)) return 4;
	return 3;
}

export function workflowProgress(task: Task, syncing = false) {
	const index = locate(task);
	const active = task.attempts.find(
		(a) => a.active && a.role === task.role && a.dispatchedAt && !a.acceptedAt && !a.stoppedAt
	);
	const state = syncing
		? 'sync'
		: task.status === 'aborted'
			? 'stopped'
			: task.pendingDecision
				? 'decision'
				: task.displayStatus === 'Blocked'
					? 'blocked'
					: index === 6
						? 'ready'
						: active
							? 'running'
							: 'waiting';
	return { index, state, active } as const;
}
