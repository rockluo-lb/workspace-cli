import { sameSnapshot, snapshot } from '../portable/artifacts.js';
import { AppError } from '../shared/errors.js';
import type { ExecutionPlan, ProgressState, TaskStatus } from '../shared/types.js';
import { assertTaskTransition } from '../state/state-machine.js';
import type { WorkflowServices } from './workflow-services.js';

export function requireValue<T>(value: T | null, code: AppError['code'], message: string): T {
	if (value === null) {
		throw new AppError(code, message);
	}
	return value;
}

export function updateTaskStatus(progress: ProgressState, next: TaskStatus): ProgressState {
	if (progress.status === next) {
		return { ...progress };
	}
	assertTaskTransition(progress.status, next);
	return {
		...progress,
		status: next,
		statusHistory: [...(progress.statusHistory ?? []), { status: next, at: new Date().toISOString() }],
	};
}

export function branchDiffRange(progress: ProgressState, baseBranch: string): string {
	const firstCommit = progress.commits[0]?.sha;
	return firstCommit ? `${firstCommit}^..HEAD` : `${baseBranch}...HEAD`;
}

export function assertAllStepsCommitted(jiraKey: string, plan: ExecutionPlan): void {
	const open = plan.steps.filter((step) => step.status !== 'committed').map((step) => step.id);
	if (open.length > 0) {
		throw new AppError(
			'STEPS_NOT_COMMITTED',
			`Steps ${open.join(', ')} of ${jiraKey} are not committed. Commit them with \`vibe commit ${jiraKey} --step <N>\` first.`
		);
	}
}

export async function hasCurrentCheck(
	services: WorkflowServices,
	progress: ProgressState,
	plan: ExecutionPlan,
	stepId: number
) {
	const checked = progress.checkedStep;
	return (
		checked?.stepId === stepId &&
		sameSnapshot(checked.snapshot, await snapshot(services.deps.rootDir, progress, plan))
	);
}

/** Work landed after verification: the task needs branch review and verification again. */
export function reopenForVerification(progress: ProgressState): ProgressState {
	return ['pr_ready', 'verifying', 'failed', 'plan_approved', 'code_review'].includes(progress.status)
		? updateTaskStatus(progress, 'coding')
		: progress;
}

export async function requireIssue(services: WorkflowServices, jiraKey: string) {
	return requireValue(
		await services.deps.taskStore.loadIssue(jiraKey),
		'JIRA_FETCH_FAILED',
		`Issue not found for ${jiraKey}`
	);
}

export async function requirePlan(services: WorkflowServices, jiraKey: string) {
	return requireValue(
		await services.deps.taskStore.loadPlan(jiraKey),
		'PLAN_NOT_FOUND',
		`Plan not found for ${jiraKey}`
	);
}

export async function requireProgress(services: WorkflowServices, jiraKey: string) {
	return requireValue(
		await services.deps.taskStore.loadProgress(jiraKey),
		'STATE_CORRUPTED',
		`Progress not found for ${jiraKey}`
	);
}

export async function requireRepoContext(services: WorkflowServices, jiraKey: string) {
	return requireValue(
		await services.deps.taskStore.loadRepoContext(jiraKey),
		'STATE_CORRUPTED',
		`Repo context not found for ${jiraKey}`
	);
}
