import type { ExecutionPlan, ProgressState, StepType } from '../shared/types.js';
import { renderPlanMarkdown } from '../templates/plan-template.js';
import type { WorkflowServices } from './workflow-services.js';

export async function savePlanReport(
	services: WorkflowServices,
	key: string,
	progress: ProgressState,
	plan: ExecutionPlan
) {
	const markdown = renderPlanMarkdown(plan);
	if (progress.portable?.strict) await services.portable.archivePlan(key, progress, plan, markdown);
	return services.deps.taskStore.writeTaskFile(key, 'plan.md', markdown);
}

export function otherStepFiles(plan: ExecutionPlan, stepId: number): string[] {
	return plan.steps.filter((item) => item.id !== stepId).flatMap((item) => item.expectedFiles);
}

export const STEP_LABELS: Record<StepType, string> = { feat: 'Feat', refactor: 'Refactor', fix: 'Fix', style: 'Style' };
