import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { resolveSpec } from '../contracts/task-spec.js';
import { resolveDefinitions } from '../definitions/resolver.js';
import { snapshotDefinitions } from '../definitions/snapshot.js';
import { shellQuote } from '../execution/files-placeholder.js';
import { resolveScopeFiles } from '../execution/scope-files.js';
import { prepareCommands } from '../execution/test-scope.js';
import { resolveBaseRef } from '../git/base-ref.js';
import {
	assertGroupId,
	decisionsForPlan,
	mergeDecisions,
	TaskGroupStore,
	type GroupMember,
} from '../group/task-group.js';
import {
	approvedForBrief,
	candidatesFromTask,
	latestHandoffByStep,
	loadLessons,
	mergeLessons,
	renderHandoff,
	saveLessons,
} from '../memory/lessons.js';
import { findingCandidates, retrospective } from '../memory/retrospective.js';
import { mergePlanTrace } from '../planning/plan-trace.js';
import { parsePlanAmendment } from '../planning/planner.js';
import { identifyCriteria, validateAcceptanceIds, validateAcceptancePlan } from '../portable/acceptance.js';
import { hash, sameSnapshot, snapshot } from '../portable/artifacts.js';
import { issueImportSchema, materialSchema, readIssueImport } from '../portable/issue-import.js';
import { completeCheckedCommit, configureStrict, readCommitIntent, recordCommitIntent } from '../portable/strict.js';
import { PortableWorkflow } from '../portable/workflow.js';
import { ProductivityLedger } from '../productivity/ledger.js';
import { findMissingScripts } from '../repo/package-scripts.js';
import { loadProjectRules } from '../repo/project-rules.js';
import { classify, describeProfile } from '../routing/profile.js';
import { AppError } from '../shared/errors.js';
import { slimIssue } from '../shared/issue-text.js';
import { isMigrationText, issuePlainText, parityChecklistTemplate } from '../shared/migration.js';
import { resolveStateBaseDir, workspaceId } from '../shared/state-paths.js';
import type {
	AbortTaskResult,
	AddStepOptions,
	AdoptTaskResult,
	BriefOptions,
	BriefResult,
	CodeReviewResult,
	CommitStepResult,
	ContextOptions,
	ContextResult,
	ExecuteStepResult,
	ExecutionPlan,
	ExecutionPlanDraft,
	ExternalLink,
	FixStepResult,
	GroupResult,
	HandoffResult,
	JiraIssueContext,
	LearnResult,
	LessonRecord,
	PlanAmendment,
	PlanResult,
	PlanStep,
	PRBuildInput,
	ProgressState,
	PRResult,
	ResumeResult,
	ReviewResult,
	ScopeStepResult,
	StartTaskOptions,
	StartTaskResult,
	StepType,
	SyncResult,
	TaskStatus,
	TweakResult,
	VerifyResult,
	WorkflowOrchestrator,
	WorkflowOrchestratorDeps,
} from '../shared/types.js';
import {
	assertValidCommitMessage,
	assertValidJiraKey,
	commitBody,
	commitPatternFor,
	renderBranchName,
	renderCommitMessage,
} from '../shared/validation.js';
import { assertStepTransition, assertTaskTransition } from '../state/state-machine.js';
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
	if (progress.status === next) {
		return { ...progress };
	}
	assertTaskTransition(progress.status, next);
	return {
		...progress,
		status: next,
		statusHistory: [...(progress.statusHistory ?? []), { status: next, at: new Date().toISOString() }],
	};
}

const STEP_LABELS: Record<StepType, string> = { feat: 'Feat', refactor: 'Refactor', fix: 'Fix', style: 'Style' };
/** Lead tweaks stay small; anything larger goes through a coding step. */
const TWEAK_MAX_FILES = 3;
const TWEAK_MAX_LINES = 40;

/** Work landed after verification: the task needs branch review and verification again. */
function reopenForVerification(progress: ProgressState): ProgressState {
	return ['pr_ready', 'verifying', 'failed', 'plan_approved', 'code_review'].includes(progress.status)
		? updateTaskStatus(progress, 'coding')
		: progress;
}

function linkTypeFor(url: string): ExternalLink['type'] {
	if (url.includes('figma.com')) return 'figma';
	if (url.includes('confluence') || url.includes('/wiki/')) return 'confluence';
	return 'other';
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
	readonly portable: PortableWorkflow;
	readonly productivity: ProductivityLedger;
	readonly groups = new TaskGroupStore();
	constructor(private readonly deps: WorkflowOrchestratorDeps) {
		this.portable = new PortableWorkflow(deps);
		this.productivity = new ProductivityLedger(deps, this.groups);
	}

	private groupMember(progress: ProgressState): Omit<GroupMember, 'joinedAt'> {
		return {
			repository: path.basename(this.deps.rootDir),
			root: this.deps.rootDir,
			stateDir: this.deps.stateRoot,
			branch: progress.branch,
			...(progress.baseRef && { baseRef: progress.baseRef }),
		};
	}

	/**
	 * Shares decisions both ways between this repository's plan and its group:
	 * local answers are added to the group, and answers from other repositories fill unanswered questions here.
	 */
	private async exchangeDecisions(jiraKey: string, groupId: string, plan: ExecutionPlan) {
		const group = await this.groups.require(groupId);
		const { added, conflicts } = mergeDecisions(group, plan.decisions ?? [], path.basename(this.deps.rootDir));
		const { decisions, pulled } = decisionsForPlan(group, plan.decisions ?? []);
		plan.decisions = decisions;
		await this.groups.save(group);
		if (added + pulled > 0)
			await this.deps.taskStore.appendLog(
				jiraKey,
				'group.log',
				`Group ${groupId}: shared ${added} decision(s), received ${pulled}`
			);
		return { group, pushed: added, pulled, conflicts };
	}

	async startTask(jiraKey: string, options?: StartTaskOptions): Promise<StartTaskResult> {
		const prefixes = this.deps.config.jira.allowedPrefixes;
		assertValidJiraKey(jiraKey, prefixes);
		if (options?.enabledSkills?.length && !options.issueFile)
			throw new Error('--enable-skill requires a portable start with --issue');
		const enabledDefinitions = options?.enabledSkills?.length
			? await resolveDefinitions(options.enabledSkills)
			: undefined;
		await this.deps.gitService.ensureCleanWorktree();
		const initialBranch = await this.deps.gitService.getCurrentBranch();
		const fallbackBaseBranch = this.deps.config.baseBranch;
		// Resolve an explicit base before any Jira call, so a wrong base fails fast with candidates.
		const resolvedBase = options?.base ? await resolveBaseRef(this.deps.rootDir, options.base) : undefined;
		const baseBranch = resolvedBase?.ref ?? (initialBranch || fallbackBaseBranch);
		if (options?.group) assertGroupId(options.group);

		const existing = await this.deps.taskStore.loadProgress(jiraKey);
		if (existing?.portable?.strict && existing.status !== 'aborted')
			throw new Error('Resume the current strict task or abort it before starting again');
		const strict = await configureStrict(options);
		const imported = options?.issueFile ? await readIssueImport(options.issueFile, jiraKey) : undefined;
		if (imported && !options?.leadSessionId?.trim()) throw new Error('Portable start requires --lead-session');
		const issue = imported ? imported.issue : slimIssue(await this.deps.tools.jira.getIssue(jiraKey));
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
		const directLinks = imported ? imported.issue.links : await this.deps.tools.jira.getIssueLinks(jiraKey);
		const comments = imported ? [] : await this.deps.tools.jira.getIssueComments(jiraKey);
		const commentLinks = comments.flatMap((comment) => commentBodyLinks(comment.body));
		const links = mergeLinks(issue, directLinks, commentLinks);
		const classification = classify({ ...issue, links }, options?.profile, [
			...(options?.signals ?? []),
			...(options?.sourceRoot || options?.group ? ['crossRepository' as const] : []),
		]);
		const warnings: string[] = [...(resolvedBase?.warnings ?? [])];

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

		if (!initialBranch && !resolvedBase) {
			await this.deps.gitService.checkoutBaseBranch(baseBranch);
			await this.deps.gitService.pullBaseBranch(baseBranch);
		}
		const baseSha = imported
			? (resolvedBase?.sha ?? (await simpleGit(this.deps.rootDir).revparse(['HEAD'])))
			: undefined;
		const branch = renderBranchName(jiraKey, this.deps.config.branchPattern);
		const { currentBranch, definitions } = await this.deps.taskStore.startRun(jiraKey, async () => {
			const store = this.deps.taskStore;
			const runId = randomUUID();
			const definitions = imported
				? await snapshotDefinitions(
						this.deps.rootDir,
						path.join(this.deps.stateRoot, 'tasks', jiraKey),
						runId,
						options,
						enabledDefinitions,
						classification
					)
				: undefined;

			await this.deps.gitService.createBranch(branch, resolvedBase?.ref);
			const currentBranch = await this.deps.gitService.getCurrentBranch();

			await store.saveIssue(jiraKey, issue);
			await store.saveLinks(jiraKey, links);
			if (imported) await store.writeTaskFile(jiraKey, 'issue-import.json', JSON.stringify(imported, null, 2));
			const progress: ProgressState = {
				classification,
				...(imported
					? {
							portable: {
								runId,
								baseSha: baseSha!,
								leadSessionId: options!.leadSessionId!,
								definitions,
								...(strict && { strict }),
							},
						}
					: {}),
				jiraKey,
				branch,
				completedSteps: [],
				commits: [],
				status: 'initialized',
				statusHistory: [{ status: 'initialized', at: new Date().toISOString() }],
				targetRoot: this.deps.rootDir,
				sourceRoot: options?.sourceRoot,
				...(resolvedBase && {
					baseRef: resolvedBase.ref,
					...(resolvedBase.remoteBranch && { baseRemoteBranch: resolvedBase.remoteBranch }),
				}),
				...(options?.group && { group: options.group }),
			};
			await store.saveProgress(jiraKey, progress);

			await store.appendLog(
				jiraKey,
				'start.log',
				`Initialized ${jiraKey} from ${initialBranch} via ${baseBranch} onto ${currentBranch}; target=${this.deps.rootDir}; source=${options?.sourceRoot ?? 'none'}`
			);
			if (isMigrationText(issuePlainText(issue))) {
				await store.writeReport(
					jiraKey,
					'parity.md',
					parityChecklistTemplate(jiraKey, this.deps.rootDir, options?.sourceRoot)
				);
			}
			if (options?.group) await this.groups.join(options.group, jiraKey, this.groupMember(progress));
			return { currentBranch, definitions };
		});
		const confirmation = [
			`Target repository: ${this.deps.rootDir}`,
			`Base branch: ${baseBranch}${resolvedBase?.remoteBranch ? ` (PR target: ${resolvedBase.remoteBranch})` : ''}`,
			`Feature branch: ${branch}`,
			...(options?.group ? [`Group: ${options.group}`] : []),
			options?.sourceRoot
				? `Source repository (read-only): ${options.sourceRoot}`
				: 'Source repository: none (current repo is the write target)',
		].join('\n');
		const planningSkills = definitions?.skills.flatMap(({ id, roles, snapshotPath }) =>
			id && roles.includes('lead') ? [{ id, snapshotPath }] : []
		);

		return {
			jiraKey,
			classification,
			initialBranch,
			baseBranch,
			branch,
			currentBranch,
			taskDir: path.join(this.deps.stateRoot, 'tasks', jiraKey),
			warnings,
			targetRoot: this.deps.rootDir,
			sourceRoot: options?.sourceRoot,
			confirmation,
			...(options?.group && { group: options.group }),
			...(planningSkills?.length && { planningSkills }),
		};
	}

	/** Adds material retrieved after start (for example a design delivered mid-task) to a portable task. */
	private async addMaterials(jiraKey: string, file: string): Promise<void> {
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		if (!progress.portable)
			throw new AppError(
				'CAPABILITY_UNAVAILABLE',
				'Materials can only be added to portable tasks started with --issue'
			);
		await this.portable.ensureIdle(jiraKey);
		const importPath = path.join(this.deps.stateRoot, 'tasks', jiraKey, 'issue-import.json');
		const imported = await readIssueImport(importPath, jiraKey);
		const raw: unknown = await fs.readJson(file);
		const added = materialSchema
			.array()
			.min(1)
			.parse(Array.isArray(raw) ? raw : [raw]);
		const byReference = new Map(imported.materials.map((material) => [material.reference, material]));
		for (const material of added) byReference.set(material.reference, material);
		imported.materials = [...byReference.values()];
		const links = (await this.deps.taskStore.loadLinks(jiraKey)) ?? [];
		const issue = await this.deps.taskStore.loadIssue(jiraKey);
		for (const { reference } of added) {
			if (!/^https?:\/\//.test(reference) || links.some((link) => link.url === reference)) continue;
			const link = { type: linkTypeFor(reference), url: reference, source: 'manual' as const };
			links.push(link);
			imported.issue.links.push(link);
			issue?.links.push(link);
		}
		await fs.writeFile(importPath, JSON.stringify(issueImportSchema.parse(imported), null, 2));
		await this.deps.taskStore.saveLinks(jiraKey, links);
		if (issue) await this.deps.taskStore.saveIssue(jiraKey, issue);
		await this.deps.taskStore.appendLog(
			jiraKey,
			'context.log',
			`Added material: ${added.map((material) => material.reference).join(', ')}`
		);
	}

	async buildContext(jiraKey: string, options?: ContextOptions): Promise<ContextResult> {
		if (options?.materialsFile) await this.addMaterials(jiraKey, options.materialsFile);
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
		if (progress.portable?.strict) await this.portable.ensureIdle(jiraKey);
		const confluencePages = [];
		const figmaContexts = [];
		const warnings: string[] = [];

		for (const link of progress.portable ? [] : links) {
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

		const githubContext =
			!progress.portable && this.deps.config.github.repository
				? await this.deps.tools.github.getRepositoryMeta(this.deps.config.github.repository)
				: undefined;
		const repoContext = await this.deps.repoAnalyzer.analyze({
			localRepoPath: this.deps.rootDir,
			repositoryFullName: this.deps.config.github.repository,
			githubContext,
		});

		await this.deps.taskStore.saveRepoContext(jiraKey, repoContext);
		const acceptanceCriteria = progress.portable ? identifyCriteria(issue.acceptanceCriteria) : undefined;
		let content = renderContextMarkdown({
			issue,
			acceptanceCriteria,
			repoContext,
			figmaContexts,
			confluencePages,
		});
		if (progress.portable) {
			const imported = await readIssueImport(
				path.join(this.deps.stateRoot, 'tasks', jiraKey, 'issue-import.json'),
				jiraKey
			);
			const missing = links.filter(
				(link) =>
					['figma', 'confluence'].includes(link.type) &&
					!imported.materials.some((material) => material.reference === link.url)
			);
			if (missing.length)
				throw new AppError(
					'CAPABILITY_UNAVAILABLE',
					`Import retrieved material for: ${missing.map((link) => link.url).join(', ')}`
				);
			content += `\n## Retrieved issue\n${imported.issue.description ?? ''}\n`;
			content += imported.materials
				.map((material) => `\n## ${material.reference}\n${material.content}\n`)
				.join('');
		}
		if (progress.classification)
			content += '\n## Delivery profile\n' + describeProfile(progress.classification) + '\n';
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
			...(acceptanceCriteria && { acceptanceCriteria }),
		};
	}

	async generatePlan(jiraKey: string, options?: { draft?: ExecutionPlanDraft }): Promise<PlanResult> {
		if ((await this.deps.taskStore.loadProgress(jiraKey))?.portable) await this.portable.ensureIdle(jiraKey);
		if ((await this.deps.taskStore.loadProgress(jiraKey))?.portable && !options?.draft)
			throw new AppError(
				'PLAN_INVALID',
				'Portable tasks require an agent-authored plan: vibe plan --from <plan.json>'
			);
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
				`Steps ${committed.map((step) => step.id).join(', ')} of ${jiraKey} are already committed; regenerating the plan would reset them. Add more work with \`vibe fix ${jiraKey}\` or amend the strict plan with \`vibe plan ${jiraKey} --amend --from <file>\`.`
			);
		}

		if (!repoContext) {
			repoContext = (await this.buildContext(jiraKey)).repoContext;
		}

		const plan = options?.draft
			? this.deps.planner.fromDraft(jiraKey, issue.summary, options.draft)
			: await this.deps.planner.generate({
					classification: progress.classification,
					jiraKey,
					issue,
					links,
					repoContext,
					config: this.deps.config,
				});
		plan.spec = resolveSpec(
			options?.draft?.spec ??
				previousPlan?.spec ?? {
					objective: issue.summary,
					expectedBehavior: issue.acceptanceCriteria,
				}
		);
		if (!plan.decisions?.length && previousPlan?.decisions?.length) {
			plan.decisions = previousPlan.decisions;
		}
		const methods = plan.spec.verificationMethods;
		if (methods && !progress.portable)
			throw new AppError('PLAN_INVALID', 'Verification methods require portable mode');
		if (progress.portable?.strict?.acceptanceTraceVersion || methods) {
			plan.acceptanceCriteria = identifyCriteria(issue.acceptanceCriteria);
			if (methods) {
				validateAcceptanceIds(Object.keys(methods), plan.acceptanceCriteria, 'Verification methods');
				for (const criterion of plan.acceptanceCriteria) {
					const kinds = methods[criterion.id];
					if (!kinds) throw new AppError('PLAN_INVALID', 'Specify verification methods for ' + criterion.id);
					criterion.verificationMethods = kinds;
				}
			}
			validateAcceptancePlan(plan);
		}
		mergePlanTrace(plan, options?.draft ?? {}, previousPlan ?? undefined);
		if (options?.draft) await this.validatePlanCommands(plan.steps);

		const shared = progress.group ? await this.exchangeDecisions(jiraKey, progress.group, plan) : undefined;
		await this.deps.taskStore.savePlan(jiraKey, plan);
		const reportPath = await this.savePlanReport(jiraKey, progress, plan);
		const rebased =
			progress.status === 'initialized' ? { ...progress, status: 'context_ready' as TaskStatus } : progress;
		const nextProgress = updateTaskStatus(rebased, 'planned');
		await this.deps.taskStore.saveProgress(jiraKey, nextProgress);
		await this.deps.taskStore.appendLog(jiraKey, 'plan.log', `Generated plan with ${plan.steps.length} steps`);

		return {
			jiraKey,
			plan,
			reportPath,
			...(shared && {
				group: { id: shared.group.id, pushed: shared.pushed, pulled: shared.pulled },
				...(shared.conflicts.length > 0 && {
					warnings: shared.conflicts.map(
						(conflict) => `Group decision conflict, kept this repository's answer: ${conflict}`
					),
				}),
			}),
		};
	}

	async amendPlan(jiraKey: string, input: PlanAmendment): Promise<PlanResult> {
		const amendment = parsePlanAmendment(input);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		if (!progress.portable?.strict?.acceptanceTraceVersion)
			throw new AppError('PLAN_INVALID', 'Plan amendments require a strict task with acceptance tracing');
		if (progress.status === 'aborted') throw new AppError('STATE_CORRUPTED', 'The task is aborted');
		await this.portable.ensureIdle(jiraKey);
		const previous = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const current = await snapshot(this.deps.rootDir, progress, previous);
		if (!current.clean) throw new AppError('GIT_DIRTY_WORKTREE', 'Amendments require a clean worktree');
		const amendmentHash = hash(JSON.stringify(amendment));
		if (previous.appliedAmendments?.includes(amendmentHash)) {
			const reportPath = await this.deps.taskStore.writeTaskFile(
				jiraKey,
				'plan.md',
				renderPlanMarkdown(previous)
			);
			return { jiraKey, plan: previous, reportPath };
		}
		const lastStep = Math.max(0, ...previous.steps.map(({ id }) => id));
		const appendedSteps = amendment.steps?.length
			? this.deps.planner.fromDraft(jiraKey, previous.summary, { steps: amendment.steps }).steps.map((step) => ({
					...step,
					id: lastStep + step.id,
					origin: 'extend' as const,
				}))
			: [];
		const plan: ExecutionPlan = {
			...previous,
			steps: [...previous.steps, ...appendedSteps],
			appliedAmendments: [...(previous.appliedAmendments ?? []), amendmentHash],
		};
		validateAcceptancePlan(plan);
		mergePlanTrace(plan, amendment, previous);

		if (
			(plan.requirementRevisions?.length ?? 0) === (previous.requirementRevisions?.length ?? 0) &&
			(plan.sharedImpacts?.length ?? 0) === (previous.sharedImpacts?.length ?? 0)
		)
			throw new AppError(
				'PLAN_INVALID',
				'The amendment must add a requirement revision or shared impact. Use vibe fix or extend for steps alone.'
			);
		await this.validatePlanCommands(appendedSteps);
		const nextProgress = updateTaskStatus(progress, 'planned');
		nextProgress.currentStep = plan.steps.find((step) => step.status !== 'committed')?.id;
		nextProgress.lastError = undefined;
		const markdown = renderPlanMarkdown(plan);
		await this.portable.archivePlan(jiraKey, progress, plan, markdown);
		// Reopen approval before publishing the amended plan so an interrupted write leaves a resumable stage.
		await this.deps.taskStore.saveProgress(jiraKey, nextProgress);
		await this.deps.taskStore.savePlan(jiraKey, plan);
		const reportPath = await this.deps.taskStore.writeTaskFile(jiraKey, 'plan.md', markdown);
		await this.deps.taskStore.appendLog(
			jiraKey,
			'plan.log',
			`Amended plan with ${appendedSteps.length} follow-up steps`
		);
		return { jiraKey, plan, reportPath };
	}

	private async validatePlanCommands(steps: PlanStep[]) {
		const missing: string[] = [];
		for (const step of steps) {
			for (const command of await findMissingScripts(this.deps.rootDir, step.verifyCommands))
				missing.push(`step ${step.id}: \`${command}\``);
		}
		if (missing.length > 0)
			throw new AppError(
				'PLAN_INVALID',
				`Plan file runs package scripts that do not exist in package.json:\n${missing.map((item) => `- ${item}`).join('\n')}`
			);
	}

	/** Puts an already started task into a cross-repository group for its ticket. */
	async joinGroup(jiraKey: string, groupId: string): Promise<GroupResult> {
		assertGroupId(groupId);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		if (progress.portable) await this.portable.ensureIdle(jiraKey);
		if (progress.group && progress.group !== groupId) {
			throw new AppError('GROUP_CONFLICT', `Task ${jiraKey} already belongs to group ${progress.group}.`);
		}
		await this.groups.join(groupId, jiraKey, this.groupMember(progress));
		await this.deps.taskStore.saveProgress(jiraKey, { ...progress, group: groupId });
		const moved = await this.productivity.moveEstimatesToGroup(jiraKey, groupId);
		const synced = await this.syncGroup(jiraKey);
		return { ...synced, warnings: [...moved.warnings, ...synced.warnings] };
	}

	/** Exchanges decisions with the group and reports every member repository's state. */
	async syncGroup(jiraKey: string): Promise<GroupResult> {
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			`Progress not found for ${jiraKey}`
		);
		if (!progress.group) {
			throw new AppError(
				'GROUP_CONFLICT',
				`Task ${jiraKey} is not in a group. Join one with \`vibe group ${jiraKey} --join <id>\`.`
			);
		}
		if (progress.portable) await this.portable.ensureIdle(jiraKey);
		const plan = await this.deps.taskStore.loadPlan(jiraKey);
		let pushed = 0;
		let pulled = 0;
		let conflicts: string[] = [];
		let group = await this.groups.require(progress.group);
		if (plan) {
			const shared = await this.exchangeDecisions(jiraKey, progress.group, plan);
			({ group, pushed, pulled, conflicts } = shared);
			if (pulled > 0) {
				await this.deps.taskStore.savePlan(jiraKey, plan);
				await this.savePlanReport(jiraKey, progress, plan);
			}
		}
		const members = await Promise.all(
			group.members.map(async (member) => {
				const file = path.join(member.stateDir, 'tasks', group.jiraKey, 'progress.json');
				const state = (await fs.pathExists(file)) ? ((await fs.readJson(file)) as ProgressState) : null;
				const status: TaskStatus | 'missing' = state?.status ?? 'missing';
				return {
					repository: member.repository,
					root: member.root,
					branch: member.branch,
					...(member.baseRef && { baseRef: member.baseRef }),
					status,
					commits: state?.commits.length ?? 0,
				};
			})
		);
		return {
			jiraKey,
			group: group.id,
			members,
			decisions: group.decisions.length,
			pushed,
			pulled,
			estimates: group.estimates.length,
			warnings: conflicts.map(
				(conflict) => `Group decision conflict, kept this repository's answer: ${conflict}`
			),
			nextAction:
				pulled > 0 && plan && !plan.steps.some((step) => step.status === 'committed')
					? `vibe review ${jiraKey}`
					: (await this.resumeTask(jiraKey)).nextAction,
		};
	}

	private async savePlanReport(key: string, progress: ProgressState, plan: ExecutionPlan) {
		const markdown = renderPlanMarkdown(plan);
		if (progress.portable?.strict) await this.portable.archivePlan(key, progress, plan, markdown);
		return this.deps.taskStore.writeTaskFile(key, 'plan.md', markdown);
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

		if (progress.portable?.strict) await this.portable.ensureIdle(jiraKey);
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

		const report = renderReviewReport(review);
		if (progress.portable?.strict) {
			await this.portable.archivePlanCheck(jiraKey, progress, report);
			const reportPath = await this.deps.taskStore.writeReport(jiraKey, 'plan-check.md', report);
			await this.deps.taskStore.saveProgress(jiraKey, { ...progress, reviewIteration: iteration });
			return { jiraKey, review, reportPath, nextAction: `vibe brief ${jiraKey} --role plan-review` };
		}
		const reportPath = await this.deps.taskStore.writeReport(jiraKey, 'review.md', report);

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

		if (progress.portable && !options?.dryRun) await this.portable.requireActive(jiraKey, 'coding', stepId);
		const beforeCheck =
			!progress.portable && !options?.dryRun ? await snapshot(this.deps.rootDir, progress, plan) : undefined;
		const result = await this.deps.executor.execute({
			jiraKey,
			step,
			repoContext,
			dryRun: options?.dryRun,
			maxFiles: this.deps.config.planning.maxFilesPerStep,
			changedFiles: options?.dryRun ? [] : await this.deps.gitService.getDiffFiles(),
		});

		if (progress.portable && !options?.dryRun)
			await this.portable.recordChecks(jiraKey, 'coding', result.verifyResults ?? [], stepId);
		const failedVerify = (result.verifyResults ?? []).filter((item) => item.code !== 0);
		const changedDuringCheck =
			beforeCheck && !sameSnapshot(beforeCheck, await snapshot(this.deps.rootDir, progress, plan));
		const emptyChecks = !options?.dryRun && !result.verifyResults?.length;
		if (changedDuringCheck || emptyChecks || failedVerify.length > 0) {
			if (step.status !== 'failed') {
				assertStepTransition(step.status, 'failed');
				step.status = 'failed';
			}
			await this.deps.taskStore.savePlan(jiraKey, plan);
			const failing = progress.status === 'failed' ? progress : updateTaskStatus(progress, 'failed');
			failing.currentStep = stepId;
			delete failing.checkedStep;
			failing.lastError = changedDuringCheck
				? 'Files changed during verification. Rerun the step checks.'
				: emptyChecks
					? 'No applicable step checks. Configure a check covering the changed files.'
					: failedVerify.map((item) => `${item.command} exited ${item.code}`).join('; ');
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
		nextProgress.lastError = undefined;
		if (beforeCheck) nextProgress.checkedStep = { stepId, snapshot: beforeCheck };
		nextProgress.currentStep = stepId;
		nextProgress.codeReviewIteration = 0;
		await this.deps.taskStore.saveProgress(jiraKey, nextProgress);
		await this.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Executed step ${stepId}`);

		return result;
	}

	async requireLegacyCodeReview(key: string) {
		if ((await this.deps.taskStore.loadProgress(key))?.portable?.strict)
			throw new Error('Strict tasks require the delegated reviewer; use vibe brief --role branch-review');
	}

	async reviewCode(jiraKey: string, stepId: number): Promise<CodeReviewResult> {
		await this.requireLegacyCodeReview(jiraKey);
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

	private async hasCurrentCheck(progress: ProgressState, plan: ExecutionPlan, stepId: number) {
		const checked = progress.checkedStep;
		return (
			checked?.stepId === stepId &&
			sameSnapshot(checked.snapshot, await snapshot(this.deps.rootDir, progress, plan))
		);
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
		const intentPath = progress.portable?.strict ? this.portable.commitIntentPath(jiraKey, progress) : undefined;
		const pending = intentPath && (await readCommitIntent(intentPath));
		if (pending) {
			await this.portable.ensureIdle(jiraKey, true);
			if (progress.status === 'aborted' || pending.step !== stepId || pending.message !== step.commitMessage)
				throw new Error(
					`Checked commit intent refers to step ${pending.step}; restore its reviewed plan before retrying`
				);
			const sha = await completeCheckedCommit(this.deps.rootDir, progress.branch, pending, () =>
				this.deps.gitService.commit(step.commitMessage)
			);
			return this.recordStepCommit(jiraKey, progress, plan, step, sha, [], [], intentPath);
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

		if (progress.portable) {
			await this.portable.ensureIdle(jiraKey);
			await this.portable.requirePass(jiraKey, 'coding', stepId);
		} else if (!(await this.hasCurrentCheck(progress, plan, stepId))) {
			throw new AppError(
				'STEP_NOT_CHECKED',
				`Missing or stale checks. Rerun vibe code ${jiraKey} --step ${stepId} before committing.`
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

		const git = progress.portable?.strict ? simpleGit(this.deps.rootDir) : undefined;
		if (git) {
			const staged = (await git.raw(['diff', '--cached', '--name-only', '--no-renames', '-z']))
				.split('\0')
				.filter(Boolean);
			if (staged.some((file) => !changedFiles.includes(path.normalize(file))))
				throw new Error('Strict commit found staged files outside the checked changes');
		}
		await this.deps.gitService.addFiles(changedFiles);

		const runCommit = () => this.deps.gitService.commit(step.commitMessage);
		const sha = intentPath
			? await completeCheckedCommit(
					this.deps.rootDir,
					progress.branch,
					await recordCommitIntent(
						intentPath,
						this.deps.rootDir,
						stepId,
						step.commitMessage,
						progress.commits.at(-1)?.sha ?? progress.portable!.baseSha
					),
					runCommit
				)
			: await runCommit();
		return this.recordStepCommit(jiraKey, progress, plan, step, sha, changedFiles, guard.warnings, intentPath);
	}

	private async recordStepCommit(
		jiraKey: string,
		progress: ProgressState,
		plan: ExecutionPlan,
		step: PlanStep,
		sha: string,
		changedFiles: string[],
		warnings: string[],
		intentPath?: string
	): Promise<CommitStepResult> {
		const stepId = step.id;
		if (step.status !== 'committed') {
			assertStepTransition(step.status, 'committed');
			step.status = 'committed';
			// Legacy plans collect actual paths. Strict plans retain the approved scope.
			if (!progress.portable?.strict)
				step.expectedFiles = [...new Set([...step.expectedFiles, ...changedFiles])].sort();
			await this.deps.taskStore.savePlan(jiraKey, plan);
		}
		delete progress.checkedStep;
		const recorded = progress.commits.find((item) => item.step === stepId);
		if (recorded && recorded.sha !== sha) throw new Error('Step already records a different commit');
		if (!recorded) {
			progress.completedSteps = [...new Set([...progress.completedSteps, stepId])].sort((a, b) => a - b);
			progress.commits = [...progress.commits, { step: stepId, sha, message: step.commitMessage }];
			progress.currentStep = stepId;
			await this.deps.taskStore.saveProgress(jiraKey, progress);
			await this.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Committed step ${stepId} as ${sha}`);
		}
		if (intentPath) await fs.remove(intentPath);
		return {
			jiraKey,
			stepId,
			sha,
			message: step.commitMessage,
			...(warnings.length > 0 ? { warnings } : {}),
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
		if (progress.portable) {
			await this.portable.requirePass(jiraKey, 'branch-review');
			await this.portable.requireActive(jiraKey, 'verify');
		}
		const verifying = updateTaskStatus(
			progress.status === 'plan_approved'
				? { ...progress, status: 'coding' }
				: progress.portable && progress.status === 'pr_ready'
					? updateTaskStatus(progress, 'coding')
					: progress,
			'verifying'
		);
		await this.deps.taskStore.saveProgress(jiraKey, verifying);

		const branchFiles = await this.deps.gitService.listChangedFiles(
			branchDiffRange(progress, progress.baseRef ?? this.deps.config.baseBranch)
		);
		const results = await this.deps.verifyService.run(
			progress.portable
				? await this.portable.commands(jiraKey)
				: await prepareCommands(this.deps.rootDir, this.deps.config.verify.taskCommands, branchFiles)
		);
		if (progress.portable) await this.portable.recordChecks(jiraKey, 'verify', results);
		const reportPath = await this.deps.taskStore.writeReport(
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
			await this.deps.taskStore.saveProgress(jiraKey, failed);
			throw new AppError('VERIFY_FAILED', failed.lastError);
		}

		const waitsForAcceptance = progress.portable?.strict?.acceptanceTraceVersion || plan.spec?.verificationMethods;
		if (!waitsForAcceptance)
			await this.deps.taskStore.saveProgress(jiraKey, updateTaskStatus(verifying, 'pr_ready'));
		const outcome = waitsForAcceptance ? 'command checks passed; waiting for the acceptance result' : 'passed';
		await this.deps.taskStore.appendLog(jiraKey, 'verify.log', `Task verification ${outcome} for ${jiraKey}`);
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
		let acceptance: PRBuildInput['acceptance'];
		if (progress.portable) {
			await this.portable.ensureIdle(jiraKey);
			await this.portable.requirePass(jiraKey, 'branch-review');
			const verification = await this.portable.requirePass(jiraKey, 'verify');
			if (verification.role === 'verify') acceptance = verification.acceptance;
		}
		const prContext =
			!progress.portable && this.deps.config.github.repository
				? await this.deps.tools.github.preparePRContext(this.deps.config.github.repository, progress.branch)
				: undefined;
		const content = await this.deps.prBuilder.build({
			issue,
			links,
			plan,
			progress,
			aiDisclosure: this.deps.config.pr.aiDisclosure,
			acceptance,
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
		const canCommit =
			!progress.portable &&
			progress.status === 'coding' &&
			plan &&
			progress.currentStep &&
			currentStepStatus &&
			['coded', 'verified', 'reviewed'].includes(currentStepStatus) &&
			(await this.hasCurrentCheck(progress, plan, progress.currentStep));
		const portableNext =
			progress.portable &&
			!['initialized', 'context_ready', 'aborted'].includes(progress.status) &&
			(progress.portable.strict || !['planned', 'reviewing'].includes(progress.status))
				? await this.portable.nextAction(jiraKey)
				: undefined;
		const nextAction =
			portableNext ??
			(() => {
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
						if (canCommit) return `vibe commit ${jiraKey} --step ${progress.currentStep}`;
						if (progress.currentStep && pendingSteps.includes(progress.currentStep))
							return `vibe code ${jiraKey} --step ${progress.currentStep}`;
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
		if (progress.portable?.strict) await this.portable.ensureIdle(jiraKey);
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
		verifyCommands: string[] = [],
		options?: { fromDiff?: boolean }
	): Promise<ScopeStepResult> {
		const plan = requireValue(
			await this.deps.taskStore.loadPlan(jiraKey),
			'PLAN_NOT_FOUND',
			`Plan not found for ${jiraKey}`
		);
		const progress = await this.deps.taskStore.loadProgress(jiraKey);
		if (progress?.portable) await this.portable.ensureIdle(jiraKey);
		if (progress?.portable?.strict) {
			if (options?.fromDiff) throw new Error('Strict scope requires explicit files; --from-diff is disabled');
			await this.deps.gitService.ensureCleanWorktree();
		}
		const step = plan.steps.find((item) => item.id === stepId);
		if (!step) {
			throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
		}
		if (step.status === 'committed') {
			throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
		}
		const requested = [...files, ...(options?.fromDiff ? await this.deps.gitService.getDiffFiles() : [])];
		if (requested.length === 0 && verifyCommands.length === 0) {
			throw new AppError('PLAN_INVALID', 'Pass at least one --file, --files-from, --from-diff or --verify.');
		}
		const missing = await findMissingScripts(this.deps.rootDir, verifyCommands);
		if (missing.length > 0) {
			throw new AppError(
				'PLAN_INVALID',
				`These check commands run package scripts that do not exist in package.json:\n${missing.map((command) => `- \`${command}\``).join('\n')}`
			);
		}
		const normalized = await resolveScopeFiles(this.deps.rootDir, requested);
		step.expectedFiles = [...new Set([...step.expectedFiles, ...normalized])].sort();
		const previousVerify = step.verifyCommands;
		if (verifyCommands.length > 0) {
			step.verifyCommands = verifyCommands;
		}
		await this.deps.taskStore.savePlan(jiraKey, plan);
		if (progress?.portable?.strict) {
			await this.savePlanReport(jiraKey, progress, plan);
			if (progress.status !== 'planned')
				await this.deps.taskStore.saveProgress(jiraKey, updateTaskStatus(progress, 'planned'));
		}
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

	async addFixStep(
		jiraKey: string,
		message: string,
		files: string[],
		options: AddStepOptions = {}
	): Promise<FixStepResult> {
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
		if (progress.portable) await this.portable.ensureIdle(jiraKey);
		if (progress.portable?.strict) {
			if (options.fromDiff) throw new Error('Strict tasks require explicit files; --from-diff is disabled');
			await this.deps.gitService.ensureCleanWorktree();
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
		assertValidCommitMessage(commitMessage, this.deps.config.jira.allowedPrefixes);
		const expectedFiles = await resolveScopeFiles(this.deps.rootDir, [
			...files,
			...(options.fromDiff ? await this.deps.gitService.getDiffFiles() : []),
		]);
		if (expectedFiles.length === 0) {
			throw new AppError('PLAN_INVALID', 'Pass at least one --file, --files-from or --from-diff.');
		}
		const stepId = Math.max(0, ...plan.steps.map((item) => item.id)) + 1;
		const acceptanceIds = options.acceptanceIds ?? [];
		validateAcceptanceIds(acceptanceIds, plan.acceptanceCriteria ?? [], `Step ${stepId}`);
		const step: PlanStep = {
			id: stepId,
			title: `${label}: ${body}`,
			description:
				options.description ??
				(progress.lastError && type === 'fix'
					? `Fix after failure: ${progress.lastError}`
					: `${label}: ${body}`),
			expectedFiles,
			verifyCommands: this.deps.config.verify.stepCommands,
			commitMessage,
			status: 'pending',
			origin: options.replan ? 'extend' : 'fix',
			...(acceptanceIds.length > 0 && { acceptanceIds }),
		};
		plan.steps = [...plan.steps, step];
		await this.deps.taskStore.savePlan(jiraKey, plan);
		await this.savePlanReport(jiraKey, progress, plan);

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
		await this.deps.taskStore.saveProgress(jiraKey, reopened);
		await this.deps.taskStore.appendLog(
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
				? `vibe brief ${jiraKey} --role plan-review`
				: options.replan
					? `vibe review ${jiraKey}`
					: `vibe code ${jiraKey} --step ${stepId}`,
		};
	}

	/** Lets lead commit a small change itself; it is checked, recorded as a step, and reopens review. */
	async tweakTask(jiraKey: string, message: string, options: { type?: StepType } = {}): Promise<TweakResult> {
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
		if (progress.portable?.strict)
			throw new Error('Strict tasks delegate every change; use vibe fix and dispatch coding');
		if (progress.portable) await this.portable.ensureIdle(jiraKey);
		if (['initialized', 'context_ready', 'planned', 'reviewing', 'aborted'].includes(progress.status)) {
			throw new AppError(
				'PLAN_NOT_APPROVED',
				`Task ${jiraKey} is ${progress.status}; tweaks need an approved plan.`
			);
		}
		assertAllStepsCommitted(jiraKey, plan);
		const body = commitBody(message, '');
		if (!body) throw new AppError('STATE_CORRUPTED', 'A tweak needs a non-empty message.');
		const type = options.type ?? 'fix';
		const commitMessage = `${type}(${jiraKey}): ${body}`;
		assertValidCommitMessage(commitMessage, this.deps.config.jira.allowedPrefixes);

		const beforeCheck = await snapshot(this.deps.rootDir, progress, plan);
		const files = await this.deps.gitService.getDiffFiles();
		if (files.length === 0) throw new AppError('DIFF_OUT_OF_SCOPE', 'No changes to tweak.');
		const lines = (await this.deps.gitService.getDiffStat()).reduce(
			(sum, stat) => sum + stat.insertions + stat.deletions,
			0
		);
		if (files.length > TWEAK_MAX_FILES || lines > TWEAK_MAX_LINES) {
			throw new AppError(
				'DIFF_OUT_OF_SCOPE',
				`A tweak allows at most ${TWEAK_MAX_FILES} files and ${TWEAK_MAX_LINES} changed lines (got ${files.length} files, ${lines} lines). Use \`vibe fix ${jiraKey}\` and a coding step instead.`
			);
		}
		const stepId = Math.max(0, ...plan.steps.map((item) => item.id)) + 1;
		const step: PlanStep = {
			id: stepId,
			title: `${STEP_LABELS[type]}: ${body}`,
			description: `Lead tweak: ${body}`,
			expectedFiles: [...files].sort(),
			verifyCommands: this.deps.config.verify.stepCommands,
			commitMessage,
			status: 'pending',
			origin: 'tweak',
		};
		const guard = this.deps.diffGuard.validate(step, files);
		if (!guard.ok) throw new AppError('DIFF_OUT_OF_SCOPE', guard.errors.join('; '));
		const results = await this.deps.verifyService.run(
			await prepareCommands(this.deps.rootDir, step.verifyCommands, files)
		);
		await this.deps.taskStore.writeReport(
			jiraKey,
			`step-${stepId}-report.md`,
			renderStepReport(step, [`Lead tweak: ${body}`], results)
		);
		if (!results.length) throw new AppError('VERIFY_FAILED', 'No applicable tweak checks.');
		const failed = results.filter((item) => item.code !== 0);
		if (failed.length > 0) {
			throw new AppError(
				'VERIFY_FAILED',
				`Tweak checks failed: ${failed.map((item) => `${item.command} exited ${item.code}`).join('; ')}`
			);
		}

		if (!sameSnapshot(beforeCheck, await snapshot(this.deps.rootDir, progress, plan)))
			throw new AppError(
				'STEP_NOT_CHECKED',
				'Files changed during tweak checks. Review changes and rerun vibe tweak.'
			);
		await this.deps.gitService.addFiles(files);
		const sha = await this.deps.gitService.commit(commitMessage);
		step.status = 'committed';
		plan.steps = [...plan.steps, step];
		await this.deps.taskStore.savePlan(jiraKey, plan);
		await this.deps.taskStore.writeTaskFile(jiraKey, 'plan.md', renderPlanMarkdown(plan));
		const next = reopenForVerification(progress);
		next.completedSteps = [...new Set([...next.completedSteps, stepId])].sort((a, b) => a - b);
		next.commits = [...next.commits, { step: stepId, sha, message: commitMessage }];
		next.currentStep = stepId;
		await this.deps.taskStore.saveProgress(jiraKey, next);
		await this.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Lead tweak committed as ${sha}`);
		return {
			jiraKey,
			stepId,
			sha,
			message: commitMessage,
			files: step.expectedFiles,
			checks: results.map(({ command, code }) => ({ command, code })),
			nextAction: (await this.resumeTask(jiraKey)).nextAction,
		};
	}

	/** Records commits made on the task branch outside vibe, so state matches the branch again. */
	async syncTask(jiraKey: string): Promise<SyncResult> {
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
		if (progress.portable?.strict)
			throw new Error('Strict tasks reject unmanaged commits; use Vibe to review and commit dispatched coding');
		if (progress.portable) await this.portable.ensureIdle(jiraKey);
		if (progress.status === 'aborted') throw new AppError('STATE_CORRUPTED', `Task ${jiraKey} is aborted.`);
		assertAllStepsCommitted(jiraKey, plan);
		const git = simpleGit(this.deps.rootDir);
		const branch = await this.deps.gitService.getCurrentBranch();
		if (branch !== progress.branch) {
			throw new AppError('STATE_CORRUPTED', `Check out ${progress.branch} before syncing (on ${branch}).`);
		}
		const base =
			progress.portable?.baseSha ??
			(progress.commits[0] ? `${progress.commits[0].sha}^` : (progress.baseRef ?? this.deps.config.baseBranch));
		const known = new Set(progress.commits.map((commit) => commit.sha));
		const log = await git.raw(['log', '--reverse', '--pretty=format:%H%x09%s', `${base}..HEAD`]);
		const external = log
			.split('\n')
			.map((line) => line.split('\t'))
			.filter(([sha, subject]) => sha && subject !== undefined && !known.has(sha))
			.map(([sha, subject]) => ({ sha: sha!, message: subject! }));
		const missing = [];
		for (const commit of progress.commits) {
			try {
				await git.raw(['merge-base', '--is-ancestor', commit.sha, 'HEAD']);
			} catch {
				missing.push(commit);
			}
		}

		const adopted = [];
		let nextId = Math.max(0, ...plan.steps.map((item) => item.id));
		for (const commit of external) {
			nextId += 1;
			const files = (await git.raw(['show', '--name-only', '--pretty=format:', commit.sha]))
				.split('\n')
				.map((line) => line.trim())
				.filter(Boolean);
			plan.steps.push({
				id: nextId,
				title: commit.message,
				description: 'Recorded from a commit made outside vibe.',
				expectedFiles: files.sort(),
				verifyCommands: this.deps.config.verify.stepCommands,
				commitMessage: commit.message,
				status: 'committed',
				origin: 'sync',
			});
			adopted.push({ step: nextId, sha: commit.sha, message: commit.message });
		}
		let next = progress;
		if (adopted.length > 0 || missing.length > 0) {
			await this.deps.taskStore.savePlan(jiraKey, plan);
			await this.deps.taskStore.writeTaskFile(jiraKey, 'plan.md', renderPlanMarkdown(plan));
			next = reopenForVerification(progress);
			next.commits = [...next.commits, ...adopted];
			next.completedSteps = [...next.completedSteps, ...adopted.map((item) => item.step)];
			await this.deps.taskStore.saveProgress(jiraKey, next);
			await this.deps.taskStore.appendLog(
				jiraKey,
				'sync.log',
				`Recorded ${adopted.length} external commit(s); ${missing.length} recorded commit(s) no longer in history`
			);
		}
		return {
			jiraKey,
			adopted,
			missing,
			status: next.status,
			nextAction: (await this.resumeTask(jiraKey)).nextAction,
		};
	}

	async adoptTask(jiraKey: string): Promise<AdoptTaskResult> {
		const prefixes = this.deps.config.jira.allowedPrefixes;
		assertValidJiraKey(jiraKey, prefixes);
		const existing = await this.deps.taskStore.loadProgress(jiraKey);
		if (existing && (existing.portable || existing.status !== 'aborted')) {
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
		await this.deps.taskStore.appendLog(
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

	async buildBrief(jiraKey: string, options: BriefOptions): Promise<BriefResult> {
		if ((await this.deps.taskStore.loadProgress(jiraKey))?.portable)
			return this.portable.buildBrief(jiraKey, options);
		if (options.role === 'lead' || options.role === 'verify' || options.role === 'plan-review')
			throw new AppError(
				'CAPABILITY_UNAVAILABLE',
				'Four-role briefs require a portable task started with --issue'
			);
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
		const diffRange = branchDiffRange(progress, progress.baseRef ?? this.deps.config.baseBranch);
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
		if ((await this.deps.taskStore.loadProgress(jiraKey))?.portable?.strict)
			await this.portable.requireActive(jiraKey, 'coding', stepId);
		const body = text.trim();
		if (body.length === 0) {
			throw new AppError('STATE_CORRUPTED', 'Handoff text is empty.');
		}
		const logPath = await this.deps.taskStore.appendLog(jiraKey, 'handoff.md', `## step ${stepId}\n${body}\n`);
		return { jiraKey, stepId, logPath };
	}

	async retroTask(jiraKey: string) {
		assertValidJiraKey(jiraKey, this.deps.config.jira.allowedPrefixes);
		const progress = requireValue(
			await this.deps.taskStore.loadProgress(jiraKey),
			'STATE_CORRUPTED',
			'Task not found'
		);
		const plan = requireValue(await this.deps.taskStore.loadPlan(jiraKey), 'PLAN_NOT_FOUND', 'Plan not found');
		const results = progress.portable ? await this.portable.runResults(jiraKey, progress.portable.runId) : [];
		const { report, ...summary } = retrospective(
			progress,
			plan,
			results,
			await loadLessons(resolveStateBaseDir()),
			workspaceId(this.deps.rootDir)
		);
		const reportPath = await this.deps.taskStore.writeReport(jiraKey, 'retro.md', report);
		return { jiraKey, reportPath, ...summary };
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
		if (progress.portable) {
			await this.portable.ensureIdle(jiraKey);
			await this.portable.requirePass(jiraKey, 'verify');
		}
		const handoffLog = (await this.deps.taskStore.readLog(jiraKey, 'handoff.md')) ?? '';
		const merged = mergeLessons(await loadLessons(resolveStateBaseDir()), jiraKey, [
			...candidatesFromTask(jiraKey, plan, handoffLog, workspaceId(this.deps.rootDir)),
			...findingCandidates(
				progress.portable ? await this.portable.runResults(jiraKey, progress.portable.runId) : [],
				workspaceId(this.deps.rootDir)
			),
		]);
		await saveLessons(resolveStateBaseDir(), merged.lessons);
		await this.deps.taskStore.appendLog(jiraKey, 'learn.log', `created=${merged.created} merged=${merged.merged}`);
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
