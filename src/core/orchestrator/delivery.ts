import { requireDecisions } from '../approval/decision.js';
import { prepareCommands } from '../execution/test-scope.js';
import { AppError } from '../shared/errors.js';
import type { PRBuildInput, PRResult, VerifyResult } from '../shared/types.js';
import { humanReviewItems } from '../templates/human-review.js';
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

export async function verifyTask(services: WorkflowServices, jiraKey: string): Promise<VerifyResult> {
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

	const branchFiles = await services.deps.gitService.listChangedFiles(
		branchDiffRange(progress, progress.baseRef ?? services.deps.config.baseBranch)
	);
	const results = await services.deps.verifyService.run(
		progress.portable
			? await services.portable.commands(jiraKey)
			: await prepareCommands(services.deps.rootDir, services.deps.config.verify.taskCommands, branchFiles)
	);
	if (progress.portable) await services.portable.recordChecks(jiraKey, 'verify', results);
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

	const waitsForAcceptance = progress.portable?.strict?.acceptanceTraceVersion || plan.spec?.verificationMethods;
	if (!waitsForAcceptance)
		await services.deps.taskStore.saveProgress(jiraKey, updateTaskStatus(verifying, 'pr_ready'));
	const outcome = waitsForAcceptance ? 'command checks passed; waiting for the acceptance result' : 'passed';
	await services.deps.taskStore.appendLog(jiraKey, 'verify.log', `Task verification ${outcome} for ${jiraKey}`);
	return {
		jiraKey,
		reportPath,
		results,
	};
}

export async function preparePR(services: WorkflowServices, jiraKey: string): Promise<PRResult> {
	const issue = await requireIssue(services, jiraKey);
	const links = (await services.deps.taskStore.loadLinks(jiraKey)) ?? [];
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	requireDecisions(progress, plan);
	assertAllStepsCommitted(jiraKey, plan);
	if (progress.status !== 'pr_ready') {
		throw new AppError(
			'TASK_NOT_VERIFIED',
			`Task ${jiraKey} is ${progress.status}, not pr_ready. Run \`vibe verify ${jiraKey}\` until it passes.`
		);
	}
	let acceptance: PRBuildInput['acceptance'];
	if (progress.portable) {
		await services.portable.ensureIdle(jiraKey);
		await services.portable.requirePass(jiraKey, 'branch-review');
		const verification = await services.portable.requirePass(jiraKey, 'verify');
		if (verification.role === 'verify') acceptance = verification.acceptance;
	}
	const prContext =
		!progress.portable && services.deps.config.github.repository
			? await services.deps.tools.github.preparePRContext(services.deps.config.github.repository, progress.branch)
			: undefined;
	const content = await services.deps.prBuilder.build({
		issue,
		links,
		plan,
		progress,
		aiDisclosure: services.deps.config.pr.aiDisclosure,
		acceptance,
		prContext,
	});
	const reportPath = await services.deps.taskStore.writeReport(jiraKey, 'pr.md', content);
	await services.deps.taskStore.appendLog(jiraKey, 'pr.log', `Generated PR draft for ${jiraKey}`);
	return {
		jiraKey,
		reportPath,
		humanReview: humanReviewItems({ plan, progress, acceptance }),
		content,
	};
}
