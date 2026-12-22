import path from 'node:path';
import type { ExecutionPlan, ProgressState, StepType } from '../shared/types.js';
import type { WorkflowServices } from './workflow-services.js';

export async function archivePlanVersion(
	services: WorkflowServices,
	key: string,
	progress: ProgressState,
	plan: ExecutionPlan
) {
	if (progress.portable) await services.portable.archivePlan(key, progress, plan);
	return path.join(services.deps.stateRoot, 'tasks', key, 'plan.json');
}

export function otherStepFiles(plan: ExecutionPlan, stepId: number): string[] {
	return plan.steps.filter((item) => item.id !== stepId).flatMap((item) => item.expectedFiles);
}

export const STEP_LABELS: Record<StepType, string> = { feat: 'Feat', refactor: 'Refactor', fix: 'Fix', style: 'Style' };
