import { requireDecisions } from '../approval/decision.js';
import { prepareCommands } from '../execution/test-scope.js';
import { AppError } from '../shared/errors.js';
import type { ExecutionPlan, PRResult, ProgressState, VerifyResult } from '../shared/types.js';
import { humanReviewItems } from '../templates/human-review.js';
import { buildDraft } from '../templates/pr-builder.js';
import { renderVerifyReport } from '../templates/report-template.js';
import type { WorkflowServices } from './workflow-services.js';
import {
	assertAllStepsCommitted,
	branchDiffRange,
	requireIssue,
	requirePlan,
	requireProgress,
	updateTaskStatus,
} from './workflow-state.js';

export async function verifyTask(
	services: WorkflowServices,
	jiraKey: string,
	resumeChecks = false
): Promise<VerifyResult> {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	requireDecisions(progress, plan);
	assertAllStepsCommitted(jiraKey, plan);
	if (progress.portable) {
		await services.portable.requirePass(jiraKey, 'branch-review');
		await services.portable.requireActive(jiraKey, 'verify');
	}
	const verifying = updateTaskStatus(
		progress.status === 'plan_approved'
			? { ...progress, status: 'coding' }
			: progress.portable && progress.status === 'pr_ready'
				? updateTaskStatus(progress, 'coding')
				: progress,
		'verifying'
	);
	await services.deps.taskStore.saveProgress(jiraKey, verifying);

	const commands = progress.portable
		? await services.portable.commands(jiraKey)
		: await prepareCommands(
				services.deps.rootDir,
				services.deps.config.verify.taskCommands,
				await services.deps.gitService.listChangedFiles(
					branchDiffRange(progress, progress.baseRef ?? services.deps.config.baseBranch)
				)
			);
	const reused =
		progress.portable && resumeChecks ? await services.portable.reusableChecks(jiraKey, commands) : undefined;
	const results = reused?.results ?? (await services.deps.verifyService.run(commands));
	if (progress.portable) await services.portable.recordChecks(jiraKey, 'verify', results, undefined, reused);
	const reportPath = await services.deps.taskStore.writeReport(
		jiraKey,
		'verify-report.md',
		renderVerifyReport(results)
	);
	const hasFailure = !results.length || results.some((result) => result.code !== 0);

	if (hasFailure) {
		const failed = updateTaskStatus(verifying, 'failed');
		failed.lastError = results.length
			? 'Task verification failed.'
			: 'Task verification failed: no applicable checks.';
		await services.deps.taskStore.saveProgress(jiraKey, failed);
		throw new AppError('VERIFY_FAILED', failed.lastError);
	}

	const waitsForAcceptance = progress.portable || plan.spec?.verificationMethods;
	if (!waitsForAcceptance)
		await services.deps.taskStore.saveProgress(jiraKey, updateTaskStatus(verifying, 'pr_ready'));
	const reuse = progress.portable ? await acceptanceReuse(services, progress, plan, reused?.attemptId) : {};
	const outcome = waitsForAcceptance ? 'command checks passed; waiting for the acceptance result' : 'passed';
	await services.deps.taskStore.appendLog(jiraKey, 'verify.log', `Task verification ${outcome} for ${jiraKey}`);
	return {
		jiraKey,
		...reuse,
		reportPath,
		results,
	};
}

async function acceptanceReuse(
	services: WorkflowServices,
	progress: ProgressState,
	plan: ExecutionPlan,
	reusedFrom?: string
) {
	if (reusedFrom) return { reusedFrom };
	if (!progress.fixes?.length && plan.steps.at(-1)?.origin !== 'fix') return {};
	// Incomplete historical evidence must never block a fresh verification.
	let reuseFallback = '没有满足当前版本、检查和范围要求的历史通过证据。';
	const prior = await services.portable
		.repairEvidence(progress.jiraKey, (reason) => {
			reuseFallback = reason;
		})
		.catch(() => {
			reuseFallback = '历史证据无法核实，需重新验收。';
			return undefined;
		});
	if (!prior) return { reuseFallback };
	const ids = prior.acceptance.map((a) => a.id);
	return {
		reuseCandidates: {
			attemptId: prior.attemptId,
			headSha: prior.headSha,
			receiptPath: prior.receiptPath,
			ids,
			recheckIds: (plan.acceptanceCriteria ?? []).map((c) => c.id).filter((id) => !ids.includes(id)),
		},
	};
}

/** Both PR drafts and learned lessons must be backed by current delivery evidence. */
export async function requireDelivery(services: WorkflowServices, jiraKey: string, purpose: 'pr' | 'learn') {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	requireDecisions(progress, plan);
	// Preserve the PR's actionable step error and learn's pre-verification status error.
	if (purpose === 'pr' || progress.status === 'pr_ready') assertAllStepsCommitted(jiraKey, plan);
	if (progress.status !== 'pr_ready') {
		throw new AppError(
			'TASK_NOT_VERIFIED',
			`Task ${jiraKey} is ${progress.status}, not pr_ready. Run \`vibe verify ${jiraKey}\` until it passes.`
		);
	}
	if (!progress.portable) return { plan, progress };
	await services.portable.ensureIdle(jiraKey);
	await services.portable.requirePass(jiraKey, 'branch-review');
	const verified = await services.portable.requirePass(jiraKey, 'verify');
	return { plan, progress, verified };
}

export async function preparePR(services: WorkflowServices, jiraKey: string): Promise<PRResult> {
	const issue = await requireIssue(services, jiraKey);

	const { plan, progress, verified } = await requireDelivery(services, jiraKey, 'pr');
	const blocker = await services.portable.deliveryTodoBlocker(progress, plan);
	if (blocker) throw new AppError('TASK_NOT_VERIFIED', blocker);
	const acceptance = verified?.role === 'verify' ? verified.acceptance : undefined;
	const prContext =
		!progress.portable && services.deps.config.github.repository
			? await services.deps.tools.github.preparePRContext(services.deps.config.github.repository, progress.branch)
			: undefined;
	const content = await buildDraft(services.deps, { issue, plan, progress, prContext }, verified);
	const reportPath = await services.deps.taskStore.writeReport(jiraKey, 'pr.md', content);
	await services.deps.taskStore.appendLog(jiraKey, 'pr.log', `Generated PR draft for ${jiraKey}`);
	return {
		jiraKey,
		reportPath,
		humanReview: humanReviewItems({ plan, progress, acceptance }),
		content,
	};
}
