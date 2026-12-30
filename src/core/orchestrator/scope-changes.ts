import { resolveScopeFiles } from '../execution/scope-files.js';
import { dispatchAction } from '../portable/next-action.js';
import { findMissingScripts } from '../repo/package-scripts.js';
import { AppError } from '../shared/errors.js';
import type {
	AddStepOptions,
	ExecutionPlan,
	FixStepResult,
	PlanStep,
	ProgressState,
	ScopeStepResult,
} from '../shared/types.js';
import { queueLocalFix } from './local-fix.js';
import { archivePlanVersion } from './plan-state.js';
import { prepareRepairStep } from './repair-step.js';
import type { WorkflowServices } from './workflow-services.js';
import { requirePlan, requireProgress, updateTaskStatus } from './workflow-state.js';

export async function addStepScope(
	services: WorkflowServices,
	jiraKey: string,
	stepId: number,
	files: string[],
	verifyCommands: string[] = [],
	options?: { fromDiff?: boolean }
): Promise<ScopeStepResult> {
	const plan = await requirePlan(services, jiraKey);
	const progress = await services.deps.taskStore.loadProgress(jiraKey);
	if (progress?.portable) {
		await services.portable.ensureIdle(jiraKey);
		if (options?.fromDiff) throw new Error('Vibe scope requires explicit files; --from-diff is disabled');
		await services.deps.gitService.ensureCleanWorktree();
	}
	const step = plan.steps.find((item) => item.id === stepId);
	if (!step) {
		throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
	}
	if (step.status === 'committed') {
		throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
	}
	const requested = [...files, ...(options?.fromDiff ? await services.deps.gitService.getDiffFiles() : [])];
	if (requested.length === 0 && verifyCommands.length === 0) {
		throw new AppError('PLAN_INVALID', 'Pass at least one --file, --files-from or --verify.');
	}
	const missing = await findMissingScripts(services.deps.rootDir, verifyCommands);
	if (missing.length > 0) {
		throw new AppError(
			'PLAN_INVALID',
			`These check commands run package scripts that do not exist in package.json:\n${missing.map((command) => `- \`${command}\``).join('\n')}`
		);
	}
	const normalized = await resolveScopeFiles(services.deps.rootDir, requested);
	step.expectedFiles = [...new Set([...step.expectedFiles, ...normalized])].sort();
	const previousVerify = step.verifyCommands;
	if (verifyCommands.length > 0) {
		step.verifyCommands = verifyCommands;
	}
	await services.deps.taskStore.savePlan(jiraKey, plan);
	if (progress?.portable) {
		await archivePlanVersion(services, jiraKey, progress, plan);
		if (progress.status !== 'planned')
			await services.deps.taskStore.saveProgress(jiraKey, updateTaskStatus(progress, 'planned'));
	}
	if (normalized.length > 0) {
		await services.deps.taskStore.appendLog(
			jiraKey,
			`step-${stepId}.log`,
			`Added scope files for step ${stepId}: ${normalized.join(', ')}`
		);
	}
	if (verifyCommands.length > 0) {
		await services.deps.taskStore.appendLog(
			jiraKey,
			`step-${stepId}.log`,
			`Replaced check commands for step ${stepId}: [${previousVerify.join(' | ')}] -> [${verifyCommands.join(' | ')}]`
		);
	}
	return {
		jiraKey,
		stepId,
		expectedFiles: step.expectedFiles,
		verifyCommands: step.verifyCommands,
	};
}

async function repairRoute(
	services: WorkflowServices,
	progress: ProgressState,
	plan: ExecutionPlan,
	step: PlanStep,
	affected: string[],
	options: AddStepOptions
) {
	const type = options.type ?? 'fix';
	if (!progress.portable || options.replan || options.failedAcceptance || (type !== 'fix' && type !== 'style'))
		return { local: false };
	if (!['coding', 'failed', 'verifying', 'pr_ready', 'plan_approved'].includes(progress.status))
		throw new AppError('PLAN_NOT_APPROVED', 'Resume the current plan before repairing it.');
	const failed = await services.portable.failedRepairCriteria(progress.jiraKey, progress, plan);

	const matching = failed.filter((id) => affected.includes(id));
	if (!matching.length) return { local: true };
	return { local: false, ids: [...new Set([...(step.acceptanceIds ?? []), ...matching])] };
}

export function addFixStep(
	services: WorkflowServices,
	key: string,
	message: string,
	files: string[],
	options?: AddStepOptions
): Promise<FixStepResult>;
export function addFixStep(
	services: WorkflowServices,
	key: string,
	message: string,
	files: string[],
	options: AddStepOptions,
	local: true
): Promise<FixStepResult | Awaited<ReturnType<typeof queueLocalFix>>>;
export async function addFixStep(
	services: WorkflowServices,
	jiraKey: string,
	message: string,
	files: string[],
	options: AddStepOptions = {},
	local = false
) {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	if (progress.portable) {
		await services.portable.ensureIdle(jiraKey, false, local);
		if (options.fromDiff) throw new Error('Vibe tasks require explicit files; --from-diff is disabled');
		await services.deps.gitService.ensureCleanWorktree();
	}
	if (progress.status === 'aborted') {
		throw new AppError('STATE_CORRUPTED', `Task ${jiraKey} is aborted.`);
	}
	const { open, step, affected } = await prepareRepairStep(
		services,
		jiraKey,
		plan,
		progress,
		message,
		files,
		options
	);
	const { id: stepId, commitMessage } = step;
	if (local && !open) {
		const route = await repairRoute(services, progress, plan, step, affected, options);
		if (route.local) return queueLocalFix(services, progress, plan, step, options.feedback?.id);
		if (route.ids) step.acceptanceIds = route.ids;
	}
	if (progress.fixes?.some((f) => !f.sha)) throw Error('Finish pending local repairs before starting a full step.');
	const updated = { ...plan, steps: [...plan.steps, step] };
	const replan =
		options.replan || (progress.portable && !(await services.portable.canReusePlan(jiraKey, progress, updated)));
	if (open && replan)
		throw new AppError(
			'PLAN_NOT_APPROVED',
			'Queue only repairs covered by the reviewed plan. Finish pending repairs before changing scope.'
		);
	const reopened =
		progress.status === 'planned' && replan
			? { ...progress }
			: updateTaskStatus(progress, replan ? 'planned' : 'plan_approved');
	reopened.currentStep = open?.id ?? stepId;
	reopened.codeReviewIteration = 0;
	reopened.lastError = undefined;
	if (options.replan) reopened.reviewIteration = 0;
	await saveRepair(services, jiraKey, plan, updated, reopened, step);
	return {
		jiraKey,
		stepId,
		commitMessage,
		expectedFiles: step.expectedFiles,
		nextAction: progress.portable
			? (replan
					? dispatchAction(jiraKey, 'plan-review')
					: dispatchAction(jiraKey, 'coding', reopened.currentStep)
				).nextAction
			: options.replan
				? `vibe review ${jiraKey}`
				: `vibe code ${jiraKey} --step ${stepId}`,
	};
}

async function saveRepair(
	services: WorkflowServices,
	jiraKey: string,
	previous: ExecutionPlan,
	plan: ExecutionPlan,
	progress: ProgressState,
	step: PlanStep
) {
	const { taskStore } = services.deps;
	await archivePlanVersion(services, jiraKey, progress, plan);
	await taskStore.savePlan(jiraKey, plan);
	try {
		await taskStore.saveProgress(jiraKey, progress);
	} catch (error) {
		await taskStore.savePlan(jiraKey, previous);
		throw error;
	}

	try {
		await taskStore.appendLog(
			jiraKey,
			`step-${step.id}.log`,
			`Added ${step.origin === 'extend' ? 'extension' : 'follow-up'} step ${step.id}: ${step.commitMessage}; files=${step.expectedFiles.join(', ')}`
		);
	} catch {
		console.warn(`${jiraKey} 第 ${step.id} 步已保存，追加日志失败。请勿重复创建步骤。`);
	}
}
