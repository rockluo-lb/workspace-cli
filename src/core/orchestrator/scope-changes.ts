import { requireDecisions } from '../approval/decision.js';
import { resolveScopeFiles } from '../execution/scope-files.js';
import { repairFiles, validateAcceptanceIds } from '../portable/acceptance.js';
import { dispatchAction } from '../portable/workflow.js';
import { findMissingScripts } from '../repo/package-scripts.js';
import { AppError } from '../shared/errors.js';
import type { AddStepOptions, FixStepResult, PlanStep, ScopeStepResult } from '../shared/types.js';
import { assertValidCommitMessage, commitBody } from '../shared/validation.js';
import { savePlanReport, STEP_LABELS } from './plan-state.js';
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
	if (progress?.portable) await services.portable.ensureIdle(jiraKey);
	if (progress?.portable?.strict) {
		if (options?.fromDiff) throw new Error('Strict scope requires explicit files; --from-diff is disabled');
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
		throw new AppError('PLAN_INVALID', 'Pass at least one --file, --files-from, --from-diff or --verify.');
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
	if (progress?.portable?.strict) {
		await savePlanReport(services, jiraKey, progress, plan);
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

export async function addFixStep(
	services: WorkflowServices,
	jiraKey: string,
	message: string,
	files: string[],
	options: AddStepOptions = {}
): Promise<FixStepResult> {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	if (progress.portable) await services.portable.ensureIdle(jiraKey);
	if (progress.portable?.strict) {
		if (options.fromDiff) throw new Error('Strict tasks require explicit files; --from-diff is disabled');
		await services.deps.gitService.ensureCleanWorktree();
	}
	if (progress.status === 'aborted') {
		throw new AppError('STATE_CORRUPTED', `Task ${jiraKey} is aborted.`);
	}
	const open = plan.steps.find((item) => item.status !== 'committed');
	if (open) {
		throw new AppError(
			'STATE_CORRUPTED',
			`Step ${open.id} is not committed yet. Fix it inside step ${open.id} instead of adding a fix step.`
		);
	}
	const body = commitBody(message, '');
	if (!body) {
		throw new AppError('STATE_CORRUPTED', 'A new step needs a non-empty message.');
	}
	const type = options.type ?? (options.replan ? 'feat' : 'fix');
	const label = STEP_LABELS[type];
	const commitMessage = `${type}(${jiraKey}): ${body}`;
	assertValidCommitMessage(commitMessage, services.deps.config.jira.allowedPrefixes);
	const expectedFiles = await resolveScopeFiles(services.deps.rootDir, [
		...files,
		...(options.fromDiff ? await services.deps.gitService.getDiffFiles() : []),
	]);
	if (expectedFiles.length === 0) {
		throw new AppError('PLAN_INVALID', 'Pass at least one --file, --files-from or --from-diff.');
	}
	const stepId = Math.max(0, ...plan.steps.map((item) => item.id)) + 1;
	const acceptanceIds = options.acceptanceIds ?? [];
	validateAcceptanceIds(acceptanceIds, plan.acceptanceCriteria ?? [], `Step ${stepId}`);
	const repair = options.feedback;
	if (repair) {
		const feedback = progress.acceptanceFeedback?.find((item) => item.request.requestId === repair.id);
		if (
			!feedback ||
			feedback.fix ||
			feedback.runId !== progress.portable?.runId ||
			progress.portable.strict ||
			acceptanceIds.length !== 1 ||
			acceptanceIds[0] !== feedback.acceptanceId ||
			type !== 'fix' ||
			options.replan ||
			options.fromDiff
		)
			throw new AppError('PLAN_INVALID', 'Invalid acceptance feedback for this repair.');
		requireDecisions(progress, plan);
		const allowed = repairFiles(plan, feedback.acceptanceId);
		if (expectedFiles.some((file) => !allowed.includes(file)))
			throw new AppError('DIFF_OUT_OF_SCOPE', 'Repair exceeds acceptance scope.');
		feedback.fix = {
			stepId,
			request: repair.request,
			author: repair.author,
			at: new Date().toISOString(),
		};
	}
	const step: PlanStep = {
		id: stepId,
		title: `${label}: ${body}`,
		description:
			options.description ??
			(progress.lastError && type === 'fix' ? `Fix after failure: ${progress.lastError}` : `${label}: ${body}`),
		expectedFiles,
		verifyCommands: services.deps.config.verify.stepCommands,
		commitMessage,
		status: 'pending',
		origin: options.replan ? 'extend' : 'fix',
		...(acceptanceIds.length > 0 && { acceptanceIds }),
	};
	// Extending the scope changes the plan itself, so it goes back through plan review.
	const replan = options.replan || Boolean(progress.portable?.strict);
	const reopened =
		progress.status === 'planned' && replan
			? { ...progress }
			: updateTaskStatus(progress, replan ? 'planned' : 'plan_approved');
	reopened.currentStep = stepId;
	reopened.codeReviewIteration = 0;
	reopened.lastError = undefined;
	if (options.replan) reopened.reviewIteration = 0;
	plan.steps = [...plan.steps, step];
	await services.deps.taskStore.savePlan(jiraKey, plan);
	await savePlanReport(services, jiraKey, progress, plan);

	await services.deps.taskStore.saveProgress(jiraKey, reopened);
	await services.deps.taskStore.appendLog(
		jiraKey,
		`step-${stepId}.log`,
		`Added ${options.replan ? 'extension' : 'follow-up'} step ${stepId}: ${commitMessage}; files=${step.expectedFiles.join(', ')}`
	);
	return {
		jiraKey,
		stepId,
		commitMessage,
		expectedFiles: step.expectedFiles,
		nextAction: progress.portable?.strict
			? dispatchAction(jiraKey, 'plan-review').nextAction
			: options.replan
				? `vibe review ${jiraKey}`
				: progress.portable
					? dispatchAction(jiraKey, 'coding', stepId).nextAction
					: `vibe code ${jiraKey} --step ${stepId}`,
	};
}
