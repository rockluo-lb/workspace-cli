import path from 'node:path';
import { pendingDecision } from '../approval/decision.js';
import { AppError } from '../shared/errors.js';
import type { AbortTaskResult, AdoptTaskResult, ExecutionPlan, ProgressState, ResumeResult } from '../shared/types.js';
import { assertValidJiraKey, commitPatternFor, renderBranchName, renderCommitMessage } from '../shared/validation.js';
import type { WorkflowServices } from './workflow-services.js';
import { hasCurrentCheck, requireProgress, updateTaskStatus } from './workflow-state.js';

export async function resumeTask(
	services: WorkflowServices,
	jiraKey: string,
	readReceipts?: ReturnType<WorkflowServices['portable']['receiptReader']>
): Promise<ResumeResult> {
	const progress = await requireProgress(services, jiraKey);
	if (progress.jiraKey !== jiraKey) throw new AppError('STATE_CORRUPTED', 'Progress key mismatch');
	const plan = await services.deps.taskStore.loadPlan(jiraKey);
	return resumeFromState(services, progress, plan, readReceipts);
}

export async function resumeFromState(
	services: WorkflowServices,
	progress: ProgressState,
	plan: ExecutionPlan | null,
	readReceipts?: ReturnType<WorkflowServices['portable']['receiptReader']>
): Promise<ResumeResult> {
	const { jiraKey } = progress;
	const pendingSteps = plan?.steps.filter((step) => step.status !== 'committed').map((step) => step.id) ?? [];
	if (progress.awaitingBase && progress.status === 'initialized')
		return {
			jiraKey,
			status: progress.status,
			pendingSteps,
			actionKind: 'base',
			questions: [`分支 ${progress.branch} 应基于哪个分支开发？`],
			blocker: '尚未指定基线分支',
			nextAction:
				'Ask the user in Simplified Chinese for the base branch of ' +
				progress.branch +
				'. After the reply, run vibe base ' +
				jiraKey +
				' --base <branch>',
		};
	const pending = pendingDecision(progress, plan);
	if (pending) {
		if (progress.portable) {
			const active = await services.portable.activeAction(jiraKey);
			if (active) return { jiraKey, status: progress.status, pendingSteps, ...active };
		}
		const reasons = [...pending.reasons, ...(pending.second?.reasons ?? [])].join(' / ');
		const questions = pending.digest
			? [pending.question.title]
			: pending.action === 'clarify'
				? pending.reasons
				: undefined;
		return {
			jiraKey,
			status: progress.status,
			nextAction: pending.nextAction,
			pendingSteps,
			decision: pending,
			questions,
			blocker: reasons,
		};
	}
	const portableNext =
		progress.portable && !['initialized', 'context_ready', 'aborted'].includes(progress.status)
			? await services.portable.nextAction(jiraKey, readReceipts)
			: undefined;
	if (portableNext) {
		const worker = await services.portable.reviewWorker(jiraKey, progress, portableNext.actionKind);
		return { jiraKey, status: progress.status, pendingSteps, ...portableNext, ...(worker && { worker }) };
	}
	const nextAction = await localNextAction(services, progress, plan, pendingSteps);

	return {
		jiraKey,
		status: progress.status,
		...(progress.status === 'failed' && { blocker: progress.lastError }),
		...(progress.status === 'pr_ready' && { actionKind: 'pr' as const }),
		nextAction,
		pendingSteps,
	};
}

async function localNextAction(
	services: WorkflowServices,
	progress: ProgressState,
	plan: ExecutionPlan | null,
	pendingSteps: number[]
) {
	const { jiraKey } = progress;
	switch (progress.status) {
		case 'initialized':
			return `vibe context ${jiraKey}`;
		case 'context_ready':
			return progress.portable ? `vibe plan ${jiraKey} --from <plan.json>` : `vibe plan ${jiraKey}`;
		case 'planned':
			return `vibe review ${jiraKey}`;
		case 'reviewing':
			return `Resolve the open questions in review.md with the user, then rerun \`vibe plan ${jiraKey}\` and \`vibe review ${jiraKey}\`.`;
		case 'plan_approved':
		case 'coding':
			return codingAction(services, progress, plan, pendingSteps);
		case 'code_review':
			return `vibe code-review ${jiraKey} --step ${progress.currentStep ?? pendingSteps[0] ?? 1}`;
		case 'verifying':
			return `vibe verify ${jiraKey}`;
		case 'pr_ready':
			return `vibe pr ${jiraKey}`;
		case 'failed':
			return `Inspect logs under ${path.join(services.deps.stateRoot, 'tasks', jiraKey, 'logs')} and rerun the last safe command.`;
		case 'aborted':
			return `Task ${jiraKey} is aborted. Re-run vibe start if you want a fresh task.`;
	}
}

async function codingAction(
	services: WorkflowServices,
	progress: ProgressState,
	plan: ExecutionPlan | null,
	pendingSteps: number[]
) {
	const { jiraKey } = progress;
	if (progress.status === 'coding' && progress.currentStep && pendingSteps.includes(progress.currentStep)) {
		const step = progress.currentStep;
		if (
			(progress.codeReviewIteration ?? 0) > 0 &&
			(progress.lastRiskScore ?? 0) > services.deps.config.codeReview.riskThreshold
		)
			return `Resolve the remaining findings in step-${step}-code-review.md, then rerun vibe code ${jiraKey} --step ${step}`;
		const status = plan?.steps.find((item) => item.id === step)?.status;
		if (
			plan &&
			status &&
			['coded', 'verified', 'reviewed'].includes(status) &&
			(await hasCurrentCheck(services, progress, plan, step))
		)
			return `vibe commit ${jiraKey} --step ${step}`;
		return `vibe code ${jiraKey} --step ${step}`;
	}
	return pendingSteps.length ? `vibe code ${jiraKey} --step ${pendingSteps[0]}` : `vibe verify ${jiraKey}`;
}

export async function abortTask(services: WorkflowServices, jiraKey: string): Promise<AbortTaskResult> {
	const progress = await requireProgress(services, jiraKey);
	if (progress.portable) await services.portable.ensureIdle(jiraKey);
	const aborted = updateTaskStatus(progress, 'aborted');
	await services.deps.taskStore.saveProgress(jiraKey, aborted);
	const commitLine =
		progress.commits.length > 0
			? ` Branch ${progress.branch} still has ${progress.commits.length} commit(s) and was not deleted.`
			: '';
	await services.deps.taskStore.appendLog(jiraKey, 'abort.log', `Aborted task ${jiraKey}.${commitLine}`);
	return {
		jiraKey,
		status: 'aborted',
		branch: progress.branch,
		commits: progress.commits,
	};
}

export async function adoptTask(services: WorkflowServices, jiraKey: string): Promise<AdoptTaskResult> {
	const prefixes = services.deps.config.jira.allowedPrefixes;
	assertValidJiraKey(jiraKey, prefixes);
	const existing = await services.deps.taskStore.loadProgress(jiraKey);
	if (existing && (existing.portable || existing.status !== 'aborted')) {
		throw new AppError(
			'STATE_CORRUPTED',
			`Task ${jiraKey} already has state (${existing.status}). Run \`vibe resume ${jiraKey}\`.`
		);
	}
	const branch = renderBranchName(jiraKey, services.deps.config.branchPattern);
	const currentBranch = await services.deps.gitService.getCurrentBranch();
	if (currentBranch !== branch) {
		throw new AppError(
			'STATE_CORRUPTED',
			`Current branch is ${currentBranch}. Check out ${branch} before adopting ${jiraKey}.`
		);
	}
	const pattern = commitPatternFor(prefixes);
	const matched = (await services.deps.gitService.listCommitsSince(services.deps.config.baseBranch)).filter(
		(commit) => pattern.test(commit.message) && commit.message.includes(`(${jiraKey}): `)
	);
	const taskCommits = matched.filter((commit) => commit.message.includes(`(${jiraKey})`));
	if (taskCommits.length === 0) {
		throw new AppError(
			'STATE_CORRUPTED',
			`No commits for ${jiraKey} were found on ${branch}. Adoption needs commits that match the configured message pattern.`
		);
	}
	const issue = await services.deps.taskStore.loadIssue(jiraKey);
	if (!issue) {
		await services.deps.taskStore.saveIssue(jiraKey, {
			key: jiraKey,
			summary: `Adopted ${jiraKey}`,
			acceptanceCriteria: [],
			labels: [],
			links: [],
		});
	}
	const steps = taskCommits.map((commit, index) => ({
		id: index + 1,
		title: commit.message,
		description: 'Recovered from an existing commit.',
		expectedFiles: [] as string[],
		verifyCommands: services.deps.config.verify.stepCommands,
		commitMessage: commit.message.includes(`(${jiraKey})`)
			? commit.message
			: renderCommitMessage(jiraKey, commit.message, services.deps.config.commitPattern),
		status: 'committed' as const,
	}));
	await services.deps.taskStore.savePlan(jiraKey, {
		jiraKey,
		branch,
		summary: `Adopted plan for ${jiraKey}`,
		assumptions: ['Recovered from git history after local task state was missing.'],
		risks: [],
		steps,
	});
	const progress: ProgressState = {
		jiraKey,
		branch,
		commits: taskCommits.map((commit, index) => ({
			step: index + 1,
			sha: commit.sha,
			message: commit.message,
		})),
		status: 'verifying',
		currentStep: steps.length,
		targetRoot: services.deps.rootDir,
	};
	await services.deps.taskStore.saveProgress(jiraKey, progress);
	await services.deps.taskStore.appendLog(
		jiraKey,
		'adopt.log',
		`Adopted ${taskCommits.length} commit(s) on ${branch}`
	);
	return {
		jiraKey,
		branch,
		status: progress.status,
		commits: progress.commits,
		nextAction: `vibe verify ${jiraKey}`,
	};
}
