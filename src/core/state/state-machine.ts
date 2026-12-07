import { AppError } from '../shared/errors.js';
import type { PlanStepStatus, TaskStatus } from '../shared/types.js';

const taskTransitions: Record<TaskStatus, TaskStatus[]> = {
	initialized: ['context_ready', 'planned', 'failed', 'aborted'],
	context_ready: ['planned', 'failed', 'aborted'],
	planned: ['reviewing', 'failed', 'aborted'],
	reviewing: ['planned', 'plan_approved', 'failed', 'aborted'],
	plan_approved: ['planned', 'coding', 'verifying', 'failed', 'aborted'],
	coding: ['planned', 'plan_approved', 'code_review', 'verifying', 'failed', 'aborted'],
	code_review: ['coding', 'verifying', 'failed', 'aborted'],
	verifying: ['pr_ready', 'planned', 'plan_approved', 'coding', 'failed', 'aborted'],
	pr_ready: ['planned', 'plan_approved', 'coding', 'failed', 'aborted'],
	aborted: [],
	failed: [
		'initialized',
		'context_ready',
		'planned',
		'reviewing',
		'plan_approved',
		'coding',
		'code_review',
		'verifying',
		'aborted',
	],
};

const stepTransitions: Record<PlanStepStatus, PlanStepStatus[]> = {
	pending: ['coded', 'verified', 'reviewed', 'committed', 'failed'],
	coded: ['verified', 'reviewed', 'committed', 'failed'],
	verified: ['reviewed', 'committed', 'failed'],
	reviewed: ['coded', 'verified', 'committed', 'failed'],
	committed: [],
	failed: ['pending', 'coded', 'verified', 'reviewed', 'committed'],
};

export function canTransitionTaskStatus(from: TaskStatus, to: TaskStatus): boolean {
	return taskTransitions[from].includes(to);
}

export function canTransitionStepStatus(from: PlanStepStatus, to: PlanStepStatus): boolean {
	// Rerunning `vibe code` or `vibe code-review` on the same step keeps its status.
	if (from === to && from !== 'committed') {
		return true;
	}
	return stepTransitions[from].includes(to);
}

export function assertTaskTransition(from: TaskStatus, to: TaskStatus): void {
	if (!canTransitionTaskStatus(from, to)) {
		throw new AppError('STATE_CORRUPTED', `Invalid task status transition: ${from} -> ${to}`);
	}
}

export function assertStepTransition(from: PlanStepStatus, to: PlanStepStatus): void {
	if (!canTransitionStepStatus(from, to)) {
		throw new AppError('STATE_CORRUPTED', `Invalid step status transition: ${from} -> ${to}`);
	}
}
