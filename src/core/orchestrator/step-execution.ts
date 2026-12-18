import { requireDecisions } from '../approval/decision.js';
import { expandFilesPlaceholder } from '../execution/files-placeholder.js';
import { sameSnapshot, snapshot } from '../portable/artifacts.js';
import { AppError } from '../shared/errors.js';
import type { CodeReviewResult, ExecuteStepResult, PlanStep } from '../shared/types.js';
import { assertStepTransition } from '../state/state-machine.js';
import { renderCodeReviewReport, renderStepReport } from '../templates/report-template.js';
import { otherStepFiles } from './plan-state.js';
import type { WorkflowServices } from './workflow-services.js';
import { requirePlan, requireProgress, requireRepoContext, updateTaskStatus } from './workflow-state.js';

export async function executeStep(
	services: WorkflowServices,
	jiraKey: string,
	stepId: number,
	options?: { dryRun?: boolean }
): Promise<ExecuteStepResult> {
	const plan = await requirePlan(services, jiraKey);
	const repoContext = await requireRepoContext(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	requireDecisions(progress, plan);
	const step = plan.steps.find((item) => item.id === stepId);
	if (!step) {
		throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
	}
	if (step.status === 'committed') {
		throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
	}
	if (progress.status === 'planned' || progress.status === 'reviewing') {
		throw new AppError(
			'PLAN_NOT_APPROVED',
			`Plan for ${jiraKey} is not approved yet. Run \`vibe review ${jiraKey}\` and resolve open questions until the uncertainty score is low enough.`
		);
	}

	if (progress.portable && !options?.dryRun) await services.portable.requireActive(jiraKey, 'coding', stepId);
	const beforeCheck =
		!progress.portable && !options?.dryRun ? await snapshot(services.deps.rootDir, progress, plan) : undefined;
	let changedFiles = options?.dryRun ? [] : await services.deps.gitService.getDiffFiles();
	const formats = services.deps.config.verify.formatCommands;
	if (progress.portable && formats?.length && changedFiles.length && !options?.dryRun) {
		const scope = services.deps.diffGuard.validate(step, changedFiles, otherStepFiles(plan, stepId));
		if (!scope.ok) throw new AppError('DIFF_OUT_OF_SCOPE', scope.errors.join('; '));
		const results = await services.deps.verifyService.run(
			await expandFilesPlaceholder(services.deps.rootDir, formats, changedFiles)
		);
		if (results.some((r) => r.code !== 0))
			throw new AppError(
				'VERIFY_FAILED',
				'Formatting failed before checks: ' +
					results
						.filter((r) => r.code !== 0)
						.map((r) => r.command)
						.join(', ')
			);
		changedFiles = await services.deps.gitService.getDiffFiles();
	}
	const result = await services.deps.executor.execute({
		jiraKey,
		step,
		repoContext,
		dryRun: options?.dryRun,
		maxFiles: services.deps.config.planning.maxFilesPerStep,
		changedFiles,
	});

	if (progress.portable && !options?.dryRun)
		await services.portable.recordChecks(jiraKey, 'coding', result.verifyResults ?? [], stepId);
	const failedVerify = (result.verifyResults ?? []).filter((item) => item.code !== 0);
	const changedDuringCheck =
		beforeCheck && !sameSnapshot(beforeCheck, await snapshot(services.deps.rootDir, progress, plan));
	const emptyChecks = !options?.dryRun && !result.verifyResults?.length;
	if (changedDuringCheck || emptyChecks || failedVerify.length > 0) {
		if (step.status !== 'failed') {
			assertStepTransition(step.status, 'failed');
			step.status = 'failed';
		}
		await services.deps.taskStore.savePlan(jiraKey, plan);
		const failing = progress.status === 'failed' ? progress : updateTaskStatus(progress, 'failed');
		failing.currentStep = stepId;
		delete failing.checkedStep;
		failing.lastError = changedDuringCheck
			? 'Files changed during verification. Rerun the step checks.'
			: emptyChecks
				? 'No applicable step checks. Configure a check covering the changed files.'
				: failedVerify.map((item) => `${item.command} exited ${item.code}`).join('; ');
		await services.deps.taskStore.saveProgress(jiraKey, failing);
		await services.deps.taskStore.writeReport(
			jiraKey,
			`step-${stepId}-report.md`,
			renderStepReport(step, [result.summary, ...result.warnings], result.verifyResults)
		);
		throw new AppError('VERIFY_FAILED', `Step ${stepId} verification failed: ${failing.lastError}`);
	}

	if (options?.dryRun) {
		await services.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Previewed step ${stepId} (dry-run)`);
		return result;
	}

	result.changedFiles = changedFiles;
	const nextStatus = nextStatusForExecution(result);
	assertStepTransition(step.status, nextStatus);
	step.status = nextStatus;

	await services.deps.taskStore.savePlan(jiraKey, plan);
	await services.deps.taskStore.writeReport(
		jiraKey,
		`step-${stepId}-report.md`,
		renderStepReport(step, [result.summary, ...result.warnings], result.verifyResults)
	);
	const nextProgress = progress.status === 'coding' ? progress : updateTaskStatus(progress, 'coding');
	nextProgress.lastError = undefined;
	if (beforeCheck) nextProgress.checkedStep = { stepId, snapshot: beforeCheck };
	nextProgress.currentStep = stepId;
	nextProgress.codeReviewIteration = 0;
	await services.deps.taskStore.saveProgress(jiraKey, nextProgress);
	await services.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Executed step ${stepId}`);

	return result;
}

export async function reviewCode(
	services: WorkflowServices,
	jiraKey: string,
	stepId: number
): Promise<CodeReviewResult> {
	await requireLegacyCodeReview(services, jiraKey);
	const plan = await requirePlan(services, jiraKey);
	const repoContext = await requireRepoContext(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	const step = plan.steps.find((item) => item.id === stepId);
	if (!step) {
		throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
	}
	if (step.status === 'committed') {
		throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
	}

	const changedFiles = await services.deps.gitService.getDiffFiles();
	const diffStats = await services.deps.gitService.getDiffStat();
	const scopeResult = services.deps.diffGuard.validate(step, changedFiles, otherStepFiles(plan, stepId));
	const iteration = progress.currentStep === stepId ? (progress.codeReviewIteration ?? 0) + 1 : 1;
	const review = services.deps.codeReviewer.review({
		jiraKey,
		step,
		changedFiles,
		diffStats,
		repoContext,
		scopeResult,
		config: services.deps.config,
		iteration,
	});

	const reportPath = await services.deps.taskStore.writeReport(
		jiraKey,
		`step-${stepId}-code-review.md`,
		renderCodeReviewReport(review)
	);

	const coding = progress.status === 'plan_approved' ? updateTaskStatus(progress, 'coding') : progress;
	const reviewing = coding.status === 'code_review' ? coding : updateTaskStatus(coding, 'code_review');
	reviewing.currentStep = stepId;
	reviewing.codeReviewIteration = iteration;
	reviewing.lastRiskScore = review.riskScore;

	if (review.passed && step.status !== 'pending' && step.status !== 'failed') {
		assertStepTransition(step.status, 'reviewed');
		step.status = 'reviewed';
		await services.deps.taskStore.savePlan(jiraKey, plan);
	}

	const nextProgress = updateTaskStatus(reviewing, 'coding');
	await services.deps.taskStore.saveProgress(jiraKey, nextProgress);
	await services.deps.taskStore.appendLog(
		jiraKey,
		`step-${stepId}.log`,
		`Code reviewed step ${stepId} (iteration ${iteration}): score=${review.riskScore}, passed=${review.passed}`
	);

	const nextAction = review.passed
		? `vibe commit ${jiraKey} --step ${stepId}`
		: review.retryExhausted
			? `Stop automatic retries. Resolve the remaining risk in step-${stepId}-code-review.md and rerun step checks before review.`
			: `Fix the ${review.findings.length} finding(s) in the code review report (remove over-engineering first), then rerun \`vibe code-review ${jiraKey} --step ${stepId}\`.`;

	return {
		jiraKey,
		stepId,
		review,
		reportPath,
		nextAction,
	};
}

export async function requireLegacyCodeReview(services: WorkflowServices, key: string) {
	if ((await services.deps.taskStore.loadProgress(key))?.portable)
		throw new Error('Vibe tasks require the delegated reviewer; use vibe brief --role branch-review');
}

function nextStatusForExecution(result: ExecuteStepResult): PlanStep['status'] {
	if (
		result.verifyResults &&
		result.verifyResults.length > 0 &&
		result.verifyResults.every((item) => item.code === 0)
	) {
		return 'verified';
	}
	return 'coded';
}
