import path from 'node:path';
import { resolveStateBaseDir, workspaceId } from '../shared/state-paths.js';
import { AppError } from '../shared/errors.js';
import type {
	CodeReviewResult,
	AbortTaskResult,
	AdoptTaskResult,
	BriefOptions,
	BriefResult,
	HandoffResult,
	LearnResult,
	LessonRecord,
	CommitStepResult,
	ContextResult,
	ExecuteStepResult,
	ExecutionPlan,
	ExecutionPlanDraft,
	ExternalLink,
	FixStepResult,
	JiraIssueContext,
	PlanResult,
	PlanStep,
	ProgressState,
	PRResult,
	ResumeResult,
	ReviewResult,
	ScopeStepResult,
	StartTaskOptions,
	StartTaskResult,
	TaskStatus,
	VerifyResult,
	WorkflowOrchestrator,
	WorkflowOrchestratorDeps,
} from '../shared/types.js';
import { isMigrationText, issuePlainText, parityChecklistTemplate } from '../shared/migration.js';
import { slimIssue } from '../shared/issue-text.js';
import {
	assertValidCommitMessage,
	assertValidJiraKey,
	commitBody,
	commitPatternFor,
	renderBranchName,
	renderCommitMessage,
} from '../shared/validation.js';
import { assertStepTransition, assertTaskTransition } from '../state/state-machine.js';
import {
	approvedForBrief,
	candidatesFromTask,
	latestHandoffByStep,
	loadLessons,
	mergeLessons,
	renderHandoff,
	saveLessons,
} from '../memory/lessons.js';
import { expandFilesPlaceholder, shellQuote } from '../execution/files-placeholder.js';
import { findMissingScripts } from '../repo/package-scripts.js';
import { loadProjectRules } from '../repo/project-rules.js';
import { renderBrief } from '../templates/brief-template.js';
import { renderContextMarkdown } from '../templates/context-template.js';
import { renderPlanMarkdown } from '../templates/plan-template.js';
import {
	renderCodeReviewReport,
	renderReviewReport,
	renderStepReport,
	renderVerifyReport,
} from '../templates/report-template.js';

function mergeLinks(issue: JiraIssueContext, links: ExternalLink[], commentLinks: ExternalLink[]): ExternalLink[] {
	const seen = new Set<string>();
	const merged = [...issue.links, ...links, ...commentLinks].filter((link) => {
		if (seen.has(link.url)) {
			return false;
		}
		seen.add(link.url);
		return true;
	});
	issue.links = merged;
	return merged;
}

function branchDiffRange(progress: ProgressState, baseBranch: string): string {
	const firstCommit = progress.commits[0]?.sha;
	return firstCommit ? `${firstCommit}^..HEAD` : `${baseBranch}...HEAD`;
}

function otherStepFiles(plan: ExecutionPlan, stepId: number): string[] {
	return plan.steps.filter((item) => item.id !== stepId).flatMap((item) => item.expectedFiles);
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

function requireValue<T>(value: T | null, code: AppError['code'], message: string): T {
	if (value === null) {
		throw new AppError(code, message);
	}
	return value;
}

function updateTaskStatus(progress: ProgressState, next: TaskStatus): ProgressState {
	if (progress.status !== next) {
		assertTaskTransition(progress.status, next);
	}
	return {
		...progress,
		status: next,
	};
}

function normalizeScopeFiles(files: string[]): string[] {
	return files.map((file) => {
		const relative = file.replace(/\\/g, '/').replace(/^\.\//, '');
		if (relative.startsWith('/') || relative.split('/').includes('..')) {
			throw new AppError('DIFF_OUT_OF_SCOPE', `Scope file must stay inside the repository: ${file}`);
		}
		return relative;
	});
}

function assertAllStepsCommitted(jiraKey: string, plan: ExecutionPlan): void {
	const open = plan.steps.filter((step) => step.status !== 'committed').map((step) => step.id);
	if (open.length > 0) {
		throw new AppError(
			'STEPS_NOT_COMMITTED',
			`Steps ${open.join(', ')} of ${jiraKey} are not committed. Commit them with \`vibe commit ${jiraKey} --step <N>\` first.`
		);
	}
}

function commentBodyLinks(body: string): ExternalLink[] {
	const urls = body.match(/https?:\/\/[^\s)]+/g) ?? [];
	return urls.map((url) => ({
		type: url.includes('figma.com') ? 'figma' : url.includes('confluence') ? 'confluence' : 'other',
		url,
		source: 'comment',
		title: url,
	}));
}

export class DefaultWorkflowOrchestrator implements WorkflowOrchestrator {
	constructor(private readonly deps: WorkflowOrchestratorDeps) {}

	async startTask(jiraKey: string, options?: StartTaskOptions): Promise<StartTaskResult> {
		const prefixes = this.deps.config.jira.allowedPrefixes;
		assertValidJiraKey(jiraKey, prefixes);
		await this.deps.gitService.ensureCleanWorktree();
		const initialBranch = await this.deps.gitService.getCurrentBranch();
		const fallbackBaseBranch = this.deps.config.baseBranch;
		const baseBranch = initialBranch || fallbackBaseBranch;

		const issue = slimIssue(await this.deps.tools.jira.getIssue(jiraKey));
		if (isMigrationText(issuePlainText(issue)) && !options?.confirmTarget) {
			throw new AppError(
				'TARGET_NOT_CONFIRMED',
				[
					'This issue looks like a cross-repo migration.',
					`Target repository: ${this.deps.rootDir}`,
					'Confirm this directory is the only repo to modify, then re-run with --confirm-target.',
					'Pass --source <path> when an older repository should stay read-only.',
				].join('\n')
			);
		}
		const directLinks = await this.deps.tools.jira.getIssueLinks(jiraKey);
		const comments = await this.deps.tools.jira.getIssueComments(jiraKey);
		const commentLinks = comments.flatMap((comment) => commentBodyLinks(comment.body));
		const links = mergeLinks(issue, directLinks, commentLinks);
		const warnings: string[] = [];

		for (const link of links.filter((item) => item.type === 'figma')) {
			try {
				const parsed = await this.deps.tools.figma.parseUrl(link.url);
				link.metadata = {
					...(link.metadata ?? {}),
					...(parsed.fileId ? { fileId: parsed.fileId } : {}),
					...(parsed.nodeId ? { nodeId: parsed.nodeId } : {}),
					...(parsed.mode ? { mode: parsed.mode } : {}),
				};
			} catch {
				warnings.push(`Failed to parse Figma link: ${link.url}`);
			}
		}

		if (!initialBranch) {
			await this.deps.gitService.checkoutBaseBranch(baseBranch);
			await this.deps.gitService.pullBaseBranch(baseBranch);
		}
		const branch = renderBranchName(jiraKey, this.deps.config.branchPattern);
		await this.deps.gitService.createBranch(branch);
		const currentBranch = await this.deps.gitService.getCurrentBranch();

		await this.deps.taskStore.saveIssue(jiraKey, issue);
		await this.deps.taskStore.saveLinks(jiraKey, links);
		const progress: ProgressState = {
			jiraKey,
			branch,
			completedSteps: [],
			commits: [],
			status: 'initialized',
			targetRoot: this.deps.rootDir,
			sourceRoot: options?.sourceRoot,
		};
		await this.deps.taskStore.saveProgress(jiraKey, progress);
		await this.deps.taskStore.appendLog(
			jiraKey,
			'start.log',
			`Initialized ${jiraKey} from ${initialBranch} via ${baseBranch} onto ${currentBranch}; target=${this.deps.rootDir}; source=${options?.sourceRoot ?? 'none'}`
		);
		if (isMigrationText(issuePlainText(issue))) {
			await this.deps.taskStore.writeReport(
				jiraKey,
				'parity.md',
				parityChecklistTemplate(jiraKey, this.deps.rootDir, options?.sourceRoot)
			);
		}
		const confirmation = [
			`Target repository: ${this.deps.rootDir}`,
			`Base branch: ${baseBranch}`,
			`Feature branch: ${branch}`,
			options?.sourceRoot
				? `Source repository (read-only): ${options.sourceRoot}`
				: 'Source repository: none (current repo is the write target)',
		].join('\n');

		return {
			jiraKey,
			initialBranch,
			baseBranch,
			branch,
			currentBranch,
			taskDir: path.join(this.deps.stateRoot, 'tasks', jiraKey),
			warnings,
			targetRoot: this.deps.rootDir,
			sourceRoot: options?.sourceRoot,
			confirmation,
		};
	}

	async buildContext(jiraKey: string): Promise<ContextResult> {
		const issue = requireValue(
			await this.deps.taskStore.loadIssue(jiraKey),
			'JIRA_FETCH_FAILED',
			`Issue not found for ${jiraKey}`
		);
		const links = (await this.deps.taskStore.loadLinks(jiraKey)) ?? [];
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		const confluencePages = [];
		const figmaContexts = [];
		const warnings: string[] = [];

		for (const link of links) {
			if (link.type === 'confluence') {
				const page = await this.deps.tools.jira.resolveConfluence(link.url);
				if (page) {
					confluencePages.push(page);
				}
			}
			if (link.type === 'figma') {
				try {
					const ref = await this.deps.tools.figma.parseUrl(link.url);
					const context = await this.deps.tools.figma.resolveContext(ref);
					figmaContexts.push(context);
					if (context.partial) {
						warnings.push(`Figma context is partial for ${link.url}`);
					}
				} catch (error) {
					warnings.push(
						`Unable to resolve Figma context: ${link.url} (${error instanceof Error ? error.message : String(error)})`
					);
				}
			}
		}

		const githubContext = this.deps.config.github.repository
			? await this.deps.tools.github.getRepositoryMeta(this.deps.config.github.repository)
			: undefined;
		const repoContext = await this.deps.repoAnalyzer.analyze({
			localRepoPath: this.deps.rootDir,
			repositoryFullName: this.deps.config.github.repository,
			githubContext,
		});

		await this.deps.taskStore.saveRepoContext(jiraKey, repoContext);
		const content = renderContextMarkdown({
			issue,
			repoContext,
			figmaContexts,
			confluencePages,
		});
		const reportPath = await this.deps.taskStore.writeReport(jiraKey, 'context.md', content);
		const nextProgress =
			progress.status === 'initialized' || progress.status === 'failed'
				? updateTaskStatus(progress, 'context_ready')
				: progress;
		await this.deps.taskStore.saveProgress(jiraKey, nextProgress);
		await this.deps.taskStore.appendLog(jiraKey, 'context.log', `Built context for ${jiraKey}`);

		return {
			jiraKey,
			reportPath,
			repoContext,
			warnings,
		};
	}

	async generatePlan(jiraKey: string, options?: { draft?: ExecutionPlanDraft }): Promise<PlanResult> {
		const issue = requireValue(
			await this.deps.taskStore.loadIssue(jiraKey),
			'JIRA_FETCH_FAILED',
			`Issue not found for ${jiraKey}`
		);
		const links = (await this.deps.taskStore.loadLinks(jiraKey)) ?? [];
		let repoContext = await this.deps.taskStore.loadRepoContext(jiraKey);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		const previousPlan = await this.deps.taskStore.loadPlan(jiraKey);
		const committed = (previousPlan?.steps ?? []).filter((step) => step.status === 'committed');
		if (committed.length > 0) {
			throw new AppError(
				'STEP_ALREADY_COMMITTED',
				`Steps ${committed.map((step) => step.id).join(', ')} of ${jiraKey} are already committed; regenerating the plan would reset them. Add more work with \`vibe fix ${jiraKey}\` instead.`
			);
		}

		if (!repoContext) {
			repoContext = (await this.buildContext(jiraKey)).repoContext;
		}

		const plan = options?.draft
			? this.deps.planner.fromDraft(jiraKey, issue.summary, options.draft)
			: await this.deps.planner.generate({
					jiraKey,
					issue,
					links,
					repoContext,
					config: this.deps.config,
				});
		if (!plan.decisions?.length && previousPlan?.decisions?.length) {
			plan.decisions = previousPlan.decisions;
		}
		if (options?.draft) {
			const missing: string[] = [];
			for (const step of plan.steps) {
				for (const command of await findMissingScripts(this.deps.rootDir, step.verifyCommands)) {
					missing.push(`step ${step.id}: \`${command}\``);
				}
			}
			if (missing.length > 0) {
				throw new AppError(
					'PLAN_INVALID',
					`Plan file runs package scripts that do not exist in package.json:\n${missing.map((item) => `- ${item}`).join('\n')}`
				);
			}
		}

		await this.deps.taskStore.savePlan(jiraKey, plan);
		const reportPath = await this.deps.taskStore.writeTaskFile(jiraKey, 'plan.md', renderPlanMarkdown(plan));
		const rebased =
			progress.status === 'initialized' ? { ...progress, status: 'context_ready' as TaskStatus } : progress;
		const nextProgress = updateTaskStatus(rebased, 'planned');
		await this.deps.taskStore.saveProgress(jiraKey, nextProgress);
		await this.deps.taskStore.appendLog(jiraKey, 'plan.log', `Generated plan with ${plan.steps.length} steps`);

		return {
			jiraKey,
			plan,
			reportPath,
		};
	}

	async reviewPlan(jiraKey: string): Promise<ReviewResult> {
		const issue = requireValue(
			await this.deps.taskStore.loadIssue(jiraKey),
			'JIRA_FETCH_FAILED',
			`Issue not found for ${jiraKey}`
		);
		const links = (await this.deps.taskStore.loadLinks(jiraKey)) ?? [];
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const repoContext = requireValue(
			await this.deps.taskStore.loadRepoContext(jiraKey),
			'STATE_CORRUPTED',
			`Repo context not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);

		const iteration = (progress.reviewIteration ?? 0) + 1;
		const review = this.deps.planReviewer.review({
			jiraKey,
			issue,
			links,
			repoContext,
			plan,
			config: this.deps.config,
			iteration,
			target: {
				rootDir: progress.targetRoot ?? this.deps.rootDir,
				sourceRoot: progress.sourceRoot,
			},
		});

		const reportPath = await this.deps.taskStore.writeReport(jiraKey, 'review.md', renderReviewReport(review));

		const reviewing = updateTaskStatus(progress, 'reviewing');
		reviewing.reviewIteration = iteration;
		reviewing.lastUncertaintyScore = review.uncertaintyScore;
		await this.deps.taskStore.saveProgress(jiraKey, reviewing);

		const nextAction = review.forcedApproval
			? `Plan review was force-approved with open questions. Confirm them with the user before \`vibe code ${jiraKey} --step ${plan.steps[0]?.id ?? 1}\`.`
			: review.approved
				? `vibe code ${jiraKey} --step ${plan.steps[0]?.id ?? 1}`
				: `Ask the user the ${review.openQuestions.length} open question(s), then rerun \`vibe plan ${jiraKey}\` and \`vibe review ${jiraKey}\`.`;

		if (review.approved) {
			const approved = updateTaskStatus(reviewing, 'plan_approved');
			await this.deps.taskStore.saveProgress(jiraKey, approved);
		} else {
			const backToPlanned = updateTaskStatus(reviewing, 'planned');
			await this.deps.taskStore.saveProgress(jiraKey, backToPlanned);
		}

		await this.deps.taskStore.appendLog(
			jiraKey,
			'review.log',
			`Reviewed plan (iteration ${iteration}): score=${review.uncertaintyScore}, approved=${review.approved}`
		);

		return {
			jiraKey,
			review,
			reportPath,
			nextAction,
		};
	}

	async executeStep(jiraKey: string, stepId: number, options?: { dryRun?: boolean }): Promise<ExecuteStepResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const repoContext = requireValue(
			await this.deps.taskStore.loadRepoContext(jiraKey),
			'STATE_CORRUPTED',
			`Repo context not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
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

		const result = await this.deps.executor.execute({
			jiraKey,
			step,
			repoContext,
			dryRun: options?.dryRun,
			maxFiles: this.deps.config.planning.maxFilesPerStep,
			changedFiles: options?.dryRun ? [] : await this.deps.gitService.getDiffFiles(),
		});

		const failedVerify = (result.verifyResults ?? []).filter((item) => item.code !== 0);
		if (failedVerify.length > 0) {
			if (step.status !== 'failed') {
				assertStepTransition(step.status, 'failed');
				step.status = 'failed';
			}
			await this.deps.taskStore.savePlan(jiraKey, plan);
			const failing = progress.status === 'failed' ? progress : updateTaskStatus(progress, 'failed');
			failing.currentStep = stepId;
			failing.lastError = failedVerify.map((item) => `${item.command} exited ${item.code}`).join('; ');
			await this.deps.taskStore.saveProgress(jiraKey, failing);
			await this.deps.taskStore.writeReport(
				jiraKey,
				`step-${stepId}-report.md`,
				renderStepReport(step, [result.summary, ...result.warnings], result.verifyResults)
			);
			throw new AppError('VERIFY_FAILED', `Step ${stepId} verification failed: ${failing.lastError}`);
		}

		if (options?.dryRun) {
			await this.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Previewed step ${stepId} (dry-run)`);
			return result;
		}

		const nextStatus = nextStatusForExecution(result);
		assertStepTransition(step.status, nextStatus);
		step.status = nextStatus;

		await this.deps.taskStore.savePlan(jiraKey, plan);
		await this.deps.taskStore.writeReport(
			jiraKey,
			`step-${stepId}-report.md`,
			renderStepReport(step, [result.summary, ...result.warnings], result.verifyResults)
		);
		const nextProgress = progress.status === 'coding' ? progress : updateTaskStatus(progress, 'coding');
		nextProgress.currentStep = stepId;
		nextProgress.codeReviewIteration = 0;
		await this.deps.taskStore.saveProgress(jiraKey, nextProgress);
		await this.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Executed step ${stepId}`);

		return result;
	}

	async reviewCode(jiraKey: string, stepId: number): Promise<CodeReviewResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const repoContext = requireValue(
			await this.deps.taskStore.loadRepoContext(jiraKey),
			'STATE_CORRUPTED',
			`Repo context not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		const step = plan.steps.find((item) => item.id === stepId);
		if (!step) {
			throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
		}
		if (step.status === 'committed') {
			throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
		}

		const changedFiles = await this.deps.gitService.getDiffFiles();
		const diffStats = await this.deps.gitService.getDiffStat();
		const scopeResult = this.deps.diffGuard.validate(step, changedFiles, otherStepFiles(plan, stepId));
		const iteration = (progress.codeReviewIteration ?? 0) + 1;
		const review = this.deps.codeReviewer.review({
			jiraKey,
			step,
			changedFiles,
			diffStats,
			repoContext,
			scopeResult,
			config: this.deps.config,
			iteration,
		});

		const reportPath = await this.deps.taskStore.writeReport(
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
			await this.deps.taskStore.savePlan(jiraKey, plan);
		}

		const nextProgress = updateTaskStatus(reviewing, 'coding');
		await this.deps.taskStore.saveProgress(jiraKey, nextProgress);
		await this.deps.taskStore.appendLog(
			jiraKey,
			`step-${stepId}.log`,
			`Code reviewed step ${stepId} (iteration ${iteration}): score=${review.riskScore}, passed=${review.passed}`
		);

		const nextAction = review.passed
			? `vibe commit ${jiraKey} --step ${stepId}`
			: `Fix the ${review.findings.length} finding(s) in the code review report (remove over-engineering first), then rerun \`vibe code-review ${jiraKey} --step ${stepId}\`.`;

		return {
			jiraKey,
			stepId,
			review,
			reportPath,
			nextAction,
		};
	}

	async commitStep(jiraKey: string, stepId: number): Promise<CommitStepResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		const step = plan.steps.find((item) => item.id === stepId);
		if (!step) {
			throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
		}
		if (step.status === 'committed') {
			throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
		}
		if (step.status === 'pending' || step.status === 'failed') {
			throw new AppError(
				'STEP_NOT_CHECKED',
				`Step ${stepId} has not passed its step check. Run \`vibe code ${jiraKey} --step ${stepId}\` until it passes before committing.`
			);
		}

		assertValidCommitMessage(step.commitMessage, this.deps.config.jira.allowedPrefixes);
		const changedFiles = await this.deps.gitService.getDiffFiles();
		if (changedFiles.length === 0) {
			throw new AppError('DIFF_OUT_OF_SCOPE', `No diff found for step ${stepId}.`);
		}

		const guard = this.deps.diffGuard.validate(step, changedFiles, otherStepFiles(plan, stepId));
		if (!guard.ok) {
			const outOfScope = guard.outOfScope ?? [];
			const hint =
				outOfScope.length > 0
					? `\nIf these files belong to step ${stepId}, run:\nvibe scope ${jiraKey} --step ${stepId} ${outOfScope.map((file) => `--file ${shellQuote(file)}`).join(' ')}`
					: '';
			throw new AppError('DIFF_OUT_OF_SCOPE', `${guard.errors.join('; ')}${hint}`);
		}

		await this.deps.gitService.addFiles(changedFiles);

		const sha = await this.deps.gitService.commit(step.commitMessage);
		assertStepTransition(step.status, 'committed');
		step.status = 'committed';
		// Auto-update expectedFiles with actual committed files
		step.expectedFiles = [...new Set([...step.expectedFiles, ...changedFiles])].sort();
		await this.deps.taskStore.savePlan(jiraKey, plan);

		progress.completedSteps = [...new Set([...progress.completedSteps, stepId])].sort((a, b) => a - b);
		progress.commits = [...progress.commits, { step: stepId, sha, message: step.commitMessage }];
		progress.currentStep = stepId;
		await this.deps.taskStore.saveProgress(jiraKey, progress);
		await this.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Committed step ${stepId} as ${sha}`);

		return {
			jiraKey,
			stepId,
			sha,
			message: step.commitMessage,
		};
	}

	async verifyTask(jiraKey: string): Promise<VerifyResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		assertAllStepsCommitted(jiraKey, plan);
		const verifying = updateTaskStatus(
			progress.status === 'plan_approved' ? { ...progress, status: 'coding' } : progress,
			'verifying'
		);
		await this.deps.taskStore.saveProgress(jiraKey, verifying);

		const branchFiles = await this.deps.gitService.listChangedFiles(
			branchDiffRange(progress, this.deps.config.baseBranch)
		);
		const results = await this.deps.verifyService.run(
			await expandFilesPlaceholder(this.deps.rootDir, this.deps.config.verify.taskCommands, branchFiles)
		);
		const reportPath = await this.deps.taskStore.writeReport(
			jiraKey,
			'verify-report.md',
			renderVerifyReport(results)
		);
		const hasFailure = results.some((result) => result.code !== 0);

		if (hasFailure) {
			verifying.status = 'failed';
			verifying.lastError = 'Task verification failed.';
			await this.deps.taskStore.saveProgress(jiraKey, verifying);
			throw new AppError('VERIFY_FAILED', 'Task verification failed.');
		}

		const ready = updateTaskStatus(verifying, 'pr_ready');
		await this.deps.taskStore.saveProgress(jiraKey, ready);
		await this.deps.taskStore.appendLog(jiraKey, 'verify.log', `Task verification passed for ${jiraKey}`);
		return {
			jiraKey,
			reportPath,
			results,
		};
	}

	async preparePR(jiraKey: string): Promise<PRResult> {
		const issue = requireValue(
			await this.deps.taskStore.loadIssue(jiraKey),
			'JIRA_FETCH_FAILED',
			`Issue not found for ${jiraKey}`
		);
		const links = (await this.deps.taskStore.loadLinks(jiraKey)) ?? [];
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		assertAllStepsCommitted(jiraKey, plan);
		if (progress.status !== 'pr_ready') {
			throw new AppError(
				'TASK_NOT_VERIFIED',
				`Task ${jiraKey} is ${progress.status}, not pr_ready. Run \`vibe verify ${jiraKey}\` until it passes.`
			);
		}
		const prContext = this.deps.config.github.repository
			? await this.deps.tools.github.preparePRContext(this.deps.config.github.repository, progress.branch)
			: undefined;
		const content = await this.deps.prBuilder.build({
			issue,
			links,
			plan,
			progress,
			aiDisclosure: this.deps.config.pr.aiDisclosure,
			prContext,
		});
		const reportPath = await this.deps.taskStore.writeReport(jiraKey, 'pr.md', content);
		await this.deps.taskStore.appendLog(jiraKey, 'pr.log', `Generated PR draft for ${jiraKey}`);
		return {
			jiraKey,
			reportPath,
			content,
		};
	}

	async resumeTask(jiraKey: string): Promise<ResumeResult> {
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		const plan = await this.deps.taskStore.loadPlan(jiraKey);
		const pendingSteps = plan?.steps.filter((step) => step.status !== 'committed').map((step) => step.id) ?? [];
		const currentStepStatus = plan?.steps.find((step) => step.id === progress.currentStep)?.status;
		const nextAction = (() => {
			switch (progress.status) {
				case 'initialized':
					return `vibe context ${jiraKey}`;
				case 'context_ready':
					return `vibe plan ${jiraKey}`;
				case 'planned':
					return `vibe review ${jiraKey}`;
				case 'reviewing':
					return `Resolve the open questions in review.md with the user, then rerun \`vibe plan ${jiraKey}\` and \`vibe review ${jiraKey}\`.`;
				case 'plan_approved':
					return `vibe code ${jiraKey} --step ${pendingSteps[0] ?? 1}`;
				case 'coding':
					if (
						progress.currentStep &&
						(currentStepStatus === 'coded' || currentStepStatus === 'verified' || currentStepStatus === 'reviewed')
					) {
						return `vibe commit ${jiraKey} --step ${progress.currentStep}`;
					}
					return pendingSteps.length > 0
						? `vibe code ${jiraKey} --step ${pendingSteps[0]}`
						: `vibe verify ${jiraKey}`;
				case 'code_review':
					return `vibe code-review ${jiraKey} --step ${progress.currentStep ?? pendingSteps[0] ?? 1}`;
				case 'verifying':
					return `vibe verify ${jiraKey}`;
				case 'pr_ready':
					return `vibe pr ${jiraKey}`;
				case 'failed':
					return `Inspect logs under ${path.join(this.deps.stateRoot, 'tasks', jiraKey, 'logs')} and rerun the last safe command.`;
				case 'aborted':
					return `Task ${jiraKey} is aborted. Re-run vibe start if you want a fresh task.`;
			}
		})();

		return {
			jiraKey,
			status: progress.status,
			nextAction,
			pendingSteps,
		};
	}

	async abortTask(jiraKey: string): Promise<AbortTaskResult> {
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		const aborted = updateTaskStatus(progress, 'aborted');
		await this.deps.taskStore.saveProgress(jiraKey, aborted);
		const commitLine =
			progress.commits.length > 0
				? ` Branch ${progress.branch} still has ${progress.commits.length} commit(s) and was not deleted.`
				: '';
		await this.deps.taskStore.appendLog(jiraKey, 'abort.log', `Aborted task ${jiraKey}.${commitLine}`);
		return {
			jiraKey,
			status: 'aborted',
			branch: progress.branch,
			commits: progress.commits,
		};
	}

	async addStepScope(
		jiraKey: string,
		stepId: number,
		files: string[],
		verifyCommands: string[] = []
	): Promise<ScopeStepResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const step = plan.steps.find((item) => item.id === stepId);
		if (!step) {
			throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
		}
		if (step.status === 'committed') {
			throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
		}
		if (files.length === 0 && verifyCommands.length === 0) {
			throw new AppError('PLAN_INVALID', 'Pass at least one --file or --verify.');
		}
		const missing = await findMissingScripts(this.deps.rootDir, verifyCommands);
		if (missing.length > 0) {
			throw new AppError(
				'PLAN_INVALID',
				`These check commands run package scripts that do not exist in package.json:\n${missing.map((command) => `- \`${command}\``).join('\n')}`
			);
		}
		const normalized = normalizeScopeFiles(files);
		step.expectedFiles = [...new Set([...step.expectedFiles, ...normalized])].sort();
		const previousVerify = step.verifyCommands;
		if (verifyCommands.length > 0) {
			step.verifyCommands = verifyCommands;
		}
		await this.deps.taskStore.savePlan(jiraKey, plan);
		if (normalized.length > 0) {
			await this.deps.taskStore.appendLog(
				jiraKey,
				`step-${stepId}.log`,
				`Added scope files for step ${stepId}: ${normalized.join(', ')}`
			);
		}
		if (verifyCommands.length > 0) {
			await this.deps.taskStore.appendLog(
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

	async addFixStep(jiraKey: string, message: string, files: string[]): Promise<FixStepResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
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
			throw new AppError('STATE_CORRUPTED', 'A fix step needs a non-empty message.');
		}
		const commitMessage = `fix(${jiraKey}): ${body}`;
		assertValidCommitMessage(commitMessage, this.deps.config.jira.allowedPrefixes);
		const stepId = Math.max(0, ...plan.steps.map((item) => item.id)) + 1;
		const step: PlanStep = {
			id: stepId,
			title: `Fix: ${body}`,
			description: progress.lastError ? `Fix after failure: ${progress.lastError}` : `Fix: ${body}`,
			expectedFiles: [...new Set(normalizeScopeFiles(files))].sort(),
			verifyCommands: this.deps.config.verify.stepCommands,
			commitMessage,
			status: 'pending',
		};
		plan.steps = [...plan.steps, step];
		await this.deps.taskStore.savePlan(jiraKey, plan);
		await this.deps.taskStore.writeTaskFile(jiraKey, 'plan.md', renderPlanMarkdown(plan));

		const reopened = updateTaskStatus(progress, 'plan_approved');
		reopened.currentStep = stepId;
		reopened.codeReviewIteration = 0;
		reopened.lastError = undefined;
		await this.deps.taskStore.saveProgress(jiraKey, reopened);
		await this.deps.taskStore.appendLog(
			jiraKey,
			`step-${stepId}.log`,
			`Added fix step ${stepId}: ${commitMessage}; files=${step.expectedFiles.join(', ')}`
		);
		return {
			jiraKey,
			stepId,
			commitMessage,
			expectedFiles: step.expectedFiles,
			nextAction: `vibe code ${jiraKey} --step ${stepId}`,
		};
	}

	async adoptTask(jiraKey: string): Promise<AdoptTaskResult> {
		const prefixes = this.deps.config.jira.allowedPrefixes;
		assertValidJiraKey(jiraKey, prefixes);
		const existing = await this.deps.taskStore.loadProgress(jiraKey);
		if (existing && existing.status !== 'aborted') {
			throw new AppError(
				'STATE_CORRUPTED',
				`Task ${jiraKey} already has state (${existing.status}). Run \`vibe resume ${jiraKey}\`.`
			);
		}
		const branch = renderBranchName(jiraKey, this.deps.config.branchPattern);
		const currentBranch = await this.deps.gitService.getCurrentBranch();
		if (currentBranch !== branch) {
			throw new AppError(
				'STATE_CORRUPTED',
				`Current branch is ${currentBranch}. Check out ${branch} before adopting ${jiraKey}.`
			);
		}
		const pattern = commitPatternFor(prefixes);
		const matched = (await this.deps.gitService.listCommitsSince(this.deps.config.baseBranch)).filter(
			(commit) => pattern.test(commit.message) && commit.message.includes(`(${jiraKey}): `)
		);
		const taskCommits = matched.filter((commit) => commit.message.includes(`(${jiraKey})`));
		if (taskCommits.length === 0) {
			throw new AppError(
				'STATE_CORRUPTED',
				`No commits for ${jiraKey} were found on ${branch}. Adoption needs commits that match the configured message pattern.`
			);
		}
		const issue = await this.deps.taskStore.loadIssue(jiraKey);
		if (!issue) {
			await this.deps.taskStore.saveIssue(jiraKey, {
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
			verifyCommands: this.deps.config.verify.stepCommands,
			commitMessage: commit.message.includes(`(${jiraKey})`)
				? commit.message
				: renderCommitMessage(jiraKey, commit.message, this.deps.config.commitPattern),
			status: 'committed' as const,
		}));
		await this.deps.taskStore.savePlan(jiraKey, {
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
			completedSteps: steps.map((step) => step.id),
			commits: taskCommits.map((commit, index) => ({
				step: index + 1,
				sha: commit.sha,
				message: commit.message,
			})),
			status: 'verifying',
			currentStep: steps.length,
			targetRoot: this.deps.rootDir,
		};
		await this.deps.taskStore.saveProgress(jiraKey, progress);
		await this.deps.taskStore.appendLog(jiraKey, 'adopt.log', `Adopted ${taskCommits.length} commit(s) on ${branch}`);
		return {
			jiraKey,
			branch,
			status: progress.status,
			commits: progress.commits,
			nextAction: `vibe verify ${jiraKey}`,
		};
	}

	async buildBrief(jiraKey: string, options: BriefOptions): Promise<BriefResult> {
		const issue = requireValue(
			await this.deps.taskStore.loadIssue(jiraKey),
			'JIRA_FETCH_FAILED',
			`Issue not found for ${jiraKey}`
		);
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const repoContext = requireValue(
			await this.deps.taskStore.loadRepoContext(jiraKey),
			'STATE_CORRUPTED',
			`Repo context not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		const links = (await this.deps.taskStore.loadLinks(jiraKey)) ?? [];

		let step: PlanStep | undefined;
		if (options.role !== 'branch-review') {
			step = plan.steps.find((item) => item.id === options.stepId);
			if (!step) {
				throw new AppError(
					'STEP_NOT_FOUND',
					`The ${options.role} brief needs an existing step; got --step ${options.stepId ?? 'none'} for ${jiraKey}.`
				);
			}
		}

		const files = step ? step.expectedFiles : plan.steps.flatMap((item) => item.expectedFiles);
		const rules = await loadProjectRules(this.deps.rootDir, files);
		const diffRange = branchDiffRange(progress, this.deps.config.baseBranch);
		const name = step ? `step-${step.id}-${options.role}-brief.md` : `${options.role}-brief.md`;
		const contextPath = path.join(this.deps.stateRoot, 'tasks', jiraKey, 'reports', 'context.md');
		const handoffLog = (await this.deps.taskStore.readLog(jiraKey, 'handoff.md')) ?? '';
		const lessons = approvedForBrief(await loadLessons(resolveStateBaseDir()), workspaceId(this.deps.rootDir));
		const reportPath = await this.deps.taskStore.writeReport(
			jiraKey,
			name,
			renderBrief({
				role: options.role,
				issue,
				plan,
				step,
				links,
				repoContext,
				rules,
				notes: options.notes ?? [],
				handoff: renderHandoff(latestHandoffByStep(handoffLog)),
				lessons: lessons.map((lesson) => lesson.text),
				contextPath,
				diffRange,
			})
		);
		await this.deps.taskStore.appendLog(jiraKey, 'brief.log', `Built ${name}`);

		return {
			jiraKey,
			role: options.role,
			stepId: step?.id,
			reportPath,
			appliedRules: [...(rules.agentsMd ? ['AGENTS.md'] : []), ...rules.applied.map((rule) => rule.file)],
		};
	}

	async recordHandoff(jiraKey: string, stepId: number, text: string): Promise<HandoffResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		if (!plan.steps.some((step) => step.id === stepId)) {
			throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
		}
		const body = text.trim();
		if (body.length === 0) {
			throw new AppError('STATE_CORRUPTED', 'Handoff text is empty.');
		}
		const logPath = await this.deps.taskStore.appendLog(jiraKey, 'handoff.md', `## step ${stepId}\n${body}\n`);
		return { jiraKey, stepId, logPath };
	}

	async learnTask(jiraKey: string): Promise<LearnResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		if (progress.status !== 'pr_ready') {
			throw new AppError(
				'TASK_NOT_VERIFIED',
				`Task ${jiraKey} is ${progress.status}. Run \`vibe learn\` only after \`vibe verify\` has passed.`
			);
		}
		const handoffLog = (await this.deps.taskStore.readLog(jiraKey, 'handoff.md')) ?? '';
		const merged = mergeLessons(
			await loadLessons(resolveStateBaseDir()),
			jiraKey,
			candidatesFromTask(jiraKey, plan, handoffLog, workspaceId(this.deps.rootDir))
		);
		await saveLessons(resolveStateBaseDir(), merged.lessons);
		await this.deps.taskStore.appendLog(
			jiraKey,
			'learn.log',
			`created=${merged.created} merged=${merged.merged}`
		);
		return {
			jiraKey,
			created: merged.created,
			merged: merged.merged,
			pending: merged.lessons.filter((lesson) => lesson.status === 'pending'),
		};
	}

	async listLessons(): Promise<LessonRecord[]> {
		return loadLessons(resolveStateBaseDir());
	}

	async setLessonStatus(id: string, status: 'approved' | 'rejected'): Promise<LessonRecord> {
		const lessons = await loadLessons(resolveStateBaseDir());
		const lesson = lessons.find((item) => item.id === id);
		if (!lesson) {
			throw new AppError('STATE_CORRUPTED', `No lesson with id ${id}.`);
		}
		lesson.status = status;
		await saveLessons(resolveStateBaseDir(), lessons);
		return lesson;
	}
}
