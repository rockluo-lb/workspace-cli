import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { requireDecisions } from '../approval/decision.js';
import { briefSchema, type RoleBrief } from '../contracts/brief-schema.js';
import { roleResultSchema, type RoleResult } from '../contracts/role-result-schema.js';
import { syncProjectGuidance } from '../memory/project-guidance.js';
import { learnDelivery, observeStage } from '../memory/workflow-learning.js';
import { otherStepFiles } from '../orchestrator/plan-state.js';
import { renderPlanTrace, validatePlanTrace } from '../planning/plan-trace.js';
import { loadProjectRules, type ProjectRules } from '../repo/project-rules.js';
import { AppError } from '../shared/errors.js';
import { writeJsonAtomic } from '../shared/fs-utils.js';
import type {
	BriefOptions,
	CommandResult,
	ExecutionPlan,
	ProgressState,
	ResumeResult,
	WorkflowOrchestratorDeps,
} from '../shared/types.js';
import { assertValidJiraKey } from '../shared/validation.js';
import { draftState, draftWarning } from '../state/pr-draft.js';
import { assertTaskTransition } from '../state/state-machine.js';
import { requirementVersion } from '../state/task-store.js';
import { taskTodos, todoBlocker } from '../state/todos.js';
import { buildDraft } from '../templates/pr-builder.js';
import {
	renderAcceptanceOutcomes,
	renderBranchReviewEvidence,
	validateAcceptancePlan,
	validateAcceptanceResult,
	validateBranchReviewEvidence,
} from './acceptance.js';
import {
	hash,
	planVersion,
	retainBytes,
	retainFile,
	retainPlan,
	sameInputs,
	sameSnapshot,
	snapshot,
	writeOnce,
	type Snapshot,
} from './artifacts.js';
import { assembleBrief, focusedBrief, resultTemplate, visualBrowserPolicy } from './brief.js';
import { readCommitIntent } from './checked-commit.js';
import { recoveryContext } from './continuity.js';
import {
	canStartCoding,
	chooseAction,
	dispatchAction,
	waitAction,
	type NextAction,
	type WorkerRole,
} from './next-action.js';
import { coveredRepairs, localRepairFiles, localRepairTail, unaffectedCriteria } from './repair.js';
import { assertCurrentChecks, assertFindings, readChecks } from './result-evidence.js';
import { checkScreenshots, storeScreenshot } from './screenshots.js';
import { assertSessionAvailable, codingDelta, isReview, readAssignments, reviewWorker, selectDev } from './sessions.js';
import { matchesCommands, verificationCommands } from './verification.js';
import { compactResult, normalizeWorkerFields, workerForm } from './worker-result.js';

interface Reviewer {
	initialAttempt?: string;
	sessionId: string;
	assignedAt: string;
}

interface Envelope {
	brief: RoleBrief;
	briefHash: string;
	snapshot: Snapshot;
}
interface Dispatch {
	registering?: true;
	devAction?: 'CREATE' | 'RESUME' | 'REPLACE';
	deltaPath?: string;
	attemptId: string;
	sessionId: string;
	leadSessionId: string;
	/** Start of the worker's run; with the receipt or cancellation time it gives agent execution time. */
	dispatchedAt: string;
}
type CompactReport = { bytes: Buffer; summary: string };
interface DispatchedResult {
	key: string;
	result: RoleResult;
	progress: ProgressState;
	plan: ExecutionPlan;
	current: Snapshot;
	envelope: Envelope;
	brief: RoleBrief;
	dir: string;
}
interface Receipt {
	result: RoleResult;
	snapshot: Snapshot;
	acceptedAt: string;
}

export class PortableWorkflow {
	constructor(private readonly deps: WorkflowOrchestratorDeps) {}
	private taskDir(key: string) {
		assertValidJiraKey(key, this.deps.config.jira.allowedPrefixes);
		return path.join(this.deps.stateRoot, 'tasks', key);
	}
	private history(key: string, progress: ProgressState) {
		return path.join(this.taskDir(key), 'history', progress.portable!.runId);
	}
	fixIntentPath(key: string, progress: ProgressState, id: string) {
		if (!/^FIX-\d+$/.test(id)) throw Error('Invalid repair ID');
		return path.join(this.history(key, progress), 'fixes', id, 'intent.json');
	}
	commitIntentPath(key: string, progress: ProgressState) {
		return path.join(this.history(key, progress), 'pending-commit.json');
	}
	private async reviewer(key: string, progress: ProgressState): Promise<Reviewer | undefined> {
		const file = path.join(this.history(key, progress), 'reviewer.json');
		if (await fs.pathExists(file)) return fs.readJson(file);
	}
	async reviewWorker(
		key: string,
		progress: ProgressState,
		role: ResumeResult['actionKind']
	): Promise<ResumeResult['worker']> {
		const reviewer =
			role === 'plan-review' || role === 'branch-review' ? await this.reviewer(key, progress) : undefined;
		return reviewWorker(role, reviewer?.sessionId);
	}
	async archivePlan(key: string, progress: ProgressState, plan: ExecutionPlan) {
		return (await retainPlan(this.taskDir(key), progress.portable!.runId, plan)).file;
	}
	async archivePlanCheck(key: string, progress: ProgressState, content: string) {
		const { current } = await this.context(key);
		const dir = path.join(this.history(key, progress), 'plan-checks', current.planHash);
		const file = path.join(dir, `${hash(content)}.md`);
		await retainBytes(Buffer.from(content), file);
		await writeJsonAtomic(path.join(dir, 'latest.json'), { file });
	}
	private async contextVersion(key: string, plan: ExecutionPlan, loaded?: ProjectRules) {
		const ruleFiles = plan.steps.flatMap((step) => step.expectedFiles);
		const rules = loaded ?? (await loadProjectRules(this.deps.rootDir, ruleFiles));
		const inputs = [await requirementVersion(this.taskDir(key)), rules];
		if (plan.spec) inputs.push(JSON.stringify(plan.spec));
		return hash(
			JSON.stringify(
				plan.requirementRevisions?.length || plan.sharedImpacts?.length
					? [...inputs, plan.requirementRevisions, plan.sharedImpacts]
					: inputs
			)
		);
	}
	private async latestReview(
		key: string,
		progress: ProgressState,
		role: 'plan-review' | 'branch-review',
		excluding?: string,
		receipts?: Receipt[]
	) {
		return (receipts ?? (await this.receipts(key))).find(
			(receipt) =>
				receipt.result.role === role &&
				receipt.result.runId === progress.portable!.runId &&
				receipt.result.attemptId !== excluding
		);
	}
	async canReusePlan(key: string, progress: ProgressState, plan: ExecutionPlan) {
		if (
			!progress.portable ||
			!['coding', 'failed', 'verifying', 'pr_ready', 'plan_approved'].includes(progress.status)
		)
			return false;
		try {
			requireDecisions(progress, plan);
			await this.requirePlanPass(key, progress, plan, await snapshot(this.deps.rootDir, progress, plan));
			return true;
		} catch (error) {
			if (error instanceof AppError && error.code === 'PLAN_NOT_APPROVED') return false;
			throw error;
		}
	}
	private async requirePlanPass(
		key: string,
		progress: ProgressState,
		plan: ExecutionPlan,
		current: Snapshot,
		options?: { codingBrief?: RoleBrief; receipts?: Receipt[] }
	) {
		const latest = await this.latestReview(key, progress, 'plan-review', undefined, options?.receipts);
		if (!latest || latest.result.verdict !== 'pass')
			throw new AppError(
				'PLAN_NOT_APPROVED',
				`Dispatch plan-review for the current plan: ${dispatchAction(key, 'plan-review').nextAction}`
			);
		const { brief } = await this.envelope(key, latest.result.attemptId);
		if (
			current.planHash !== latest.snapshot.planHash &&
			(brief.role !== 'plan-review' ||
				!coveredRepairs(
					plan,
					brief.steps.length,
					latest.snapshot.planHash,
					this.deps.config.verify.stepCommands
				))
		)
			throw new AppError(
				'PLAN_NOT_APPROVED',
				'Repair changes the reviewed scope. Dispatch plan-review for the current plan.'
			);
		this.validateTrace(brief, latest.result);
		const contextVersion =
			options?.codingBrief?.reviewContext.issueVersion === brief.reviewContext.issueVersion
				? options.codingBrief.reviewContext.contextVersion
				: await this.contextVersion(key, plan);
		if (
			brief.reviewContext.contextVersion !== contextVersion ||
			brief.reviewContext.issueVersion !== (await requirementVersion(this.taskDir(key)))
		)
			throw new AppError(
				'PLAN_NOT_APPROVED',
				`Plan evidence changed: ${dispatchAction(key, 'plan-review').nextAction}`
			);
	}
	/** Apply the same evidence policy at receipt creation and reuse. */
	private validateTrace(brief: RoleBrief, result: RoleResult) {
		if (result.role !== 'plan-review' && result.role !== 'branch-review' && result.role !== 'verify') return;
		const criteria = brief.acceptanceTrace;
		if (!criteria) throw new Error('The attempt brief needs the current acceptance trace');
		validateAcceptanceResult(result, criteria);
		if (result.role === 'branch-review') validateBranchReviewEvidence(result);
		return { criteria, result };
	}
	private attemptDir(key: string, id: string) {
		if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid attempt ID');
		return path.join(this.taskDir(key), 'attempts', id);
	}
	private async context(key: string) {
		const progress = await this.deps.taskStore.loadProgress(key);
		const plan = await this.deps.taskStore.loadPlan(key);
		if (!progress?.portable || !plan) throw new Error('Portable task and imported plan are required');
		if (progress.status === 'aborted') throw new Error('Task is aborted');
		return { progress, plan, current: await snapshot(this.deps.rootDir, progress, plan) };
	}
	private async envelope(key: string, id: string): Promise<Envelope> {
		const dir = this.attemptDir(key, id);
		const raw = await fs.readFile(path.join(dir, 'brief.json'), 'utf8');
		const envelope = (await fs.readJson(path.join(dir, 'envelope.json'))) as Envelope;
		if (hash(raw) !== envelope.briefHash) throw new Error('Brief content changed after assembly');
		const brief = briefSchema.parse(JSON.parse(raw));
		if (brief.attemptId !== id || brief.jiraKey !== key) throw new Error('Brief identity mismatch');
		const taskRoot = await fs.realpath(this.taskDir(key));
		for (const source of brief.contextSources) {
			const file = await fs.realpath(source.snapshotPath);
			if (!file.startsWith(taskRoot + path.sep)) throw new Error('Source outside current task');
			if (hash(await fs.readFile(file)) !== source.contentHash)
				throw new Error(`Source changed: ${source.reference}`);
		}
		return { ...envelope, brief };
	}
	async activeBrief(key: string) {
		const active = await this.active(key, true);
		if (!active) return;
		const { brief, briefHash } = await this.envelope(key, active.attemptId);
		const dir = this.attemptDir(key, active.attemptId);
		const draft = await fs.lstat(path.join(dir, 'result-draft.json')).catch((err: NodeJS.ErrnoException) => {
			if (err.code !== 'ENOENT') throw err;
		});
		return {
			...active,
			...(brief.role === 'verify' && { visualBrowserPolicy: visualBrowserPolicy(this.deps.rootDir) }),
			resultDraftAvailable: !!draft?.isFile() && draft.nlink === 1,
			role: brief.role,
			step: brief.role === 'coding' ? brief.step.id : undefined,
			briefHash,
			focusPath: path.join(dir, 'focus.json'),
			jsonPath: path.join(dir, 'brief.json'),
			reportPath: path.join(dir, 'brief.json'),
			resultReportPath: brief.reportPath,
			resultTemplate: resultTemplate(brief),
			recoveryPath: path.join(dir, 'recovery.json'),
			templatePath: path.join(dir, 'result-template.json'),
			resultDraftPath: path.join(dir, 'result-draft.json'),
		};
	}
	private async active(key: string, includeRegistration = false): Promise<Dispatch | null> {
		const file = path.join(this.taskDir(key), 'active-dispatch.json');
		if (!(await fs.pathExists(file))) return null;
		const content = await fs.readFile(file, 'utf8');
		if (!content.length)
			throw new Error(
				`Empty dispatch record. Confirm all workers stopped before running vibe dispatch-cancel ${key} --stopped`
			);
		const dispatch = JSON.parse(content) as Dispatch;
		if (dispatch.registering && !includeRegistration)
			throw new AppError('DISPATCH_MISMATCH', this.registrationRecovery(key, dispatch));
		return dispatch;
	}
	private registrationRecovery(key: string, dispatch: Dispatch) {
		return `Dispatch registration incomplete for ${dispatch.sessionId}. Do not send work. Confirm the worker stopped before running vibe dispatch-cancel ${key} --stopped, then build a fresh brief.`;
	}
	async ensureIdle(key: string, completingCommit = false, allowFix = false) {
		if (await this.active(key)) throw new Error('Wait for the active worker result before a lead mutation');
		const progress = await this.deps.taskStore.loadProgress(key);
		if (!allowFix && progress?.fixes?.some((f) => !f.sha))
			throw new Error('Finish the pending repair first: vibe resume ' + key);
		if (!completingCommit && progress?.portable) {
			const intent = await readCommitIntent(this.commitIntentPath(key, progress));
			if (intent) throw new Error(`Complete the checked commit first: vibe commit ${key} --step ${intent.step}`);
		}
	}
	async commands(key: string) {
		const { progress } = await this.context(key);
		return verificationCommands(this.deps, key, progress);
	}
	async verificationCurrent(progress: ProgressState, result: Extract<RoleResult, { role: 'verify' }>) {
		const required = await verificationCommands(this.deps, progress.jiraKey, progress);
		return matchesCommands(required, result.commands);
	}
	private async takeover(key: string, { progress, plan, current }: Awaited<ReturnType<PortableWorkflow['context']>>) {
		const last = (await this.assignments(key, progress))[0];
		if (!last || last.brief.role !== 'coding') return;
		const id = last.brief.attemptId;
		const dir = this.attemptDir(key, id);
		const file = path.join(dir, last.cancelled ? 'cancelled.json' : 'receipt.json');
		if (!(await fs.pathExists(file))) return;
		const record = await fs.readJson(file);
		if (!last.cancelled && !['blocked', 'fail'].includes(record.result?.verdict)) return;
		if (
			!record.snapshot ||
			!sameSnapshot(record.snapshot, current) ||
			!sameInputs((await this.envelope(key, id)).snapshot, current)
		)
			return;
		const stepId = last.brief.step.id;
		const step = plan.steps.find((s) => s.id === stepId && s.status !== 'committed');
		if (!step || !canStartCoding(progress, plan, step.id)) return;
		const status = await simpleGit(this.deps.rootDir).status();
		if (status.conflicted.length || status.renamed.length || status.staged.length) return;
		const files = status.files.map((f) => f.path);
		if (!files.length || !this.deps.diffGuard.validate(step, files, otherStepFiles(plan, step.id)).ok) return;
		return { id, step, dir, files, questions: record.result?.openQuestions as string[] | undefined };
	}
	private async briefOptions(
		key: string,
		options: BriefOptions,
		context: Awaited<ReturnType<PortableWorkflow['context']>>
	) {
		const { current } = context;
		if (options.takeover !== undefined) {
			const prior = current.clean ? undefined : await this.takeover(key, context);
			if (
				!prior ||
				options.role !== 'coding' ||
				prior.id !== options.takeover ||
				prior.step.id !== options.stepId
			)
				throw Error('Cannot take over changed or unrelated work. Preserve edits and inspect the diff.');
			return {
				...options,
				notes: [
					...(options.notes ?? []),
					'Continue the existing diff in ' +
						prior.files.join(', ') +
						'. Inspect prior evidence at ' +
						prior.dir +
						'. Preserve edits and rerun all step checks.',
				],
			};
		}
		if (!current.clean) throw new Error('Start each portable attempt from a clean worktree');
		return options;
	}
	private async requireBriefEligibility(
		key: string,
		options: BriefOptions,
		context: Awaited<ReturnType<PortableWorkflow['context']>>,
		readReceipts: ReturnType<PortableWorkflow['receiptReader']>
	) {
		const { progress, plan, current } = context;
		validateAcceptancePlan(plan);
		validatePlanTrace(plan);
		if (options.role !== 'lead') requireDecisions(progress, plan);

		if (!['plan-review', 'lead', 'verify'].includes(options.role))
			await this.requirePlanPass(key, progress, plan, current, { receipts: await readReceipts() });
		if (options.role === 'coding') {
			if (!canStartCoding(progress, plan, options.stepId))
				throw new AppError('PLAN_NOT_APPROVED', 'Approve the plan before dispatch');
			if (!plan.steps.some((step) => step.id === options.stepId && step.status !== 'committed'))
				throw new Error('Coding needs an open step');
		}
		if (
			['branch-review', 'verify'].includes(options.role) &&
			plan.steps.some((step) => step.status !== 'committed')
		)
			throw new AppError('STEPS_NOT_COMMITTED', 'Commit all steps before branch review or verification');
		if (options.role === 'verify')
			await this.checkedReceipt(key, 'branch-review', undefined, true, context, await readReceipts());
	}
	private async reviewMaterials(
		key: string,
		role: BriefOptions['role'],
		context: Awaited<ReturnType<PortableWorkflow['context']>>,
		readReceipts: ReturnType<PortableWorkflow['receiptReader']>
	) {
		const { progress, plan } = context;
		const history = this.history(key, progress);
		const reviewerSessionId = isReview(role) ? (await this.reviewer(key, progress))?.sessionId : undefined;
		const previous = isReview(role)
			? await this.latestReview(key, progress, role, undefined, await readReceipts())
			: undefined;
		const projectRules =
			role === 'plan-review'
				? await loadProjectRules(
						this.deps.rootDir,
						plan.steps.flatMap((s) => s.expectedFiles)
					)
				: undefined;
		if (projectRules) {
			const warning = await syncProjectGuidance(this.deps.rootDir, projectRules);
			if (warning) await this.deps.taskStore.appendLog(key, 'context.log', warning);
		}
		const contextVersion = await this.contextVersion(key, plan, projectRules);
		const reviewBaseSha =
			role === 'branch-review'
				? await this.reviewBase(key, context, previous, reviewerSessionId, contextVersion)
				: undefined;
		return { history, reviewerSessionId, previous, projectRules, contextVersion, reviewBaseSha };
	}
	async buildBrief(key: string, requested: BriefOptions) {
		const context = await this.context(key);
		const { progress, plan, current } = context;
		await this.ensureIdle(key);
		const options = await this.briefOptions(key, requested, context);
		const readReceipts = this.receiptReader(key);
		await this.requireBriefEligibility(key, options, context, readReceipts);
		const issue = await this.deps.taskStore.loadIssue(key);
		if (!issue) throw new Error('Issue is missing');
		const attemptId = randomUUID();
		const dir = this.attemptDir(key, attemptId);
		await fs.ensureDir(dir);
		const { history, reviewerSessionId, previous, projectRules, contextVersion, reviewBaseSha } =
			await this.reviewMaterials(key, options.role, context, readReceipts);
		const planCheck = path.join(history, 'plan-checks', current.planHash, 'latest.json');
		const brief = await assembleBrief({
			projectRules,
			root: this.deps.rootDir,
			taskDir: this.taskDir(key),
			attemptDir: dir,
			attemptId,
			progress,
			plan,
			issue,
			options,
			snapshot: current,
			commands: options.role === 'verify' ? await this.commands(key) : [],
			reviewContext: {
				history,
				contextVersion,
				issueVersion: await requirementVersion(this.taskDir(key)),
				reviewerSessionId,
				previousReviewAttemptId: previous?.result.attemptId,
				previousReviewPath:
					previous && path.join(this.attemptDir(key, previous.result.attemptId), 'receipt.json'),
			},
			planPath: options.role === 'plan-review' ? await this.archivePlan(key, progress, plan) : undefined,
			checkReportPath:
				options.role === 'plan-review' && (await fs.pathExists(planCheck))
					? ((await fs.readJson(planCheck)) as { file: string }).file
					: undefined,
			reviewBaseSha,
		});
		await writeOnce(path.join(dir, 'brief.json'), brief);
		await writeOnce(path.join(dir, 'focus.json'), focusedBrief(brief, path.join(dir, 'brief.json')), 0);
		await writeOnce(
			path.join(dir, 'recovery.json'),
			recoveryContext(plan, await this.runResults(key, progress.portable!.runId, readReceipts), brief),
			0
		);
		await writeOnce(path.join(dir, 'result-template.json'), workerForm(brief));
		const briefHash = hash(await fs.readFile(path.join(dir, 'brief.json')));
		await writeOnce(path.join(dir, 'envelope.json'), { briefHash, snapshot: current });
		return {
			jiraKey: key,
			role: options.role,
			stepId: options.stepId,
			attemptId,
			reviewerSessionId,
			briefHash,
			focusPath: path.join(dir, 'focus.json'),
			jsonPath: path.join(dir, 'brief.json'),
			reportPath: path.join(dir, 'brief.json'),
			resultReportPath: brief.reportPath,
			resultTemplate: resultTemplate(brief),
			recoveryPath: path.join(dir, 'recovery.json'),
			templatePath: path.join(dir, 'result-template.json'),
			resultDraftPath: path.join(dir, 'result-draft.json'),
			appliedRules: brief.rules.map((rule) => rule.sourceId),
		};
	}
	async dispatch(key: string, attemptId: string, sessionId: string) {
		await this.ensureIdle(key);
		if (!sessionId.trim()) throw new Error('A native session ID is required');
		const { progress, plan, current } = await this.context(key);
		const envelope = await this.envelope(key, attemptId);
		if (envelope.brief.runId !== progress.portable!.runId) throw new Error('Brief belongs to a different task run');
		if (!sameSnapshot(current, envelope.snapshot)) throw new Error('Brief is stale; build a fresh brief');
		requireDecisions(progress, plan);
		const role = envelope.brief.role;
		if (envelope.brief.role === 'coding' && !canStartCoding(progress, plan, envelope.brief.step.id))
			throw new AppError('PLAN_NOT_APPROVED', 'Review the current plan before dispatch');
		if (role === 'lead') throw new Error('Lead is the main session, not a dispatched worker');
		if (sessionId === progress.portable!.leadSessionId) throw new Error('Worker cannot use the lead session');
		if (envelope.brief.reviewContext.contextVersion !== (await this.contextVersion(key, plan)))
			throw new Error('Brief evidence changed; build a fresh brief');
		if (role !== 'plan-review') await this.requirePlanPass(key, progress, plan, current);
		if (role === 'verify') await this.requirePass(key, 'branch-review');
		const dispatch: Dispatch = {
			attemptId,
			sessionId,
			leadSessionId: progress.portable!.leadSessionId,
			dispatchedAt: new Date().toISOString(),
		};
		await this.registerDispatch(key, progress, envelope, dispatch);
		return dispatch;
	}
	private async prepareDevDispatch(key: string, progress: ProgressState, envelope: Envelope, dispatch: Dispatch) {
		const { sessionId, attemptId } = dispatch;
		if (envelope.brief.role === 'coding') {
			const assignments = await this.ensureSessionAvailable(key, progress, sessionId, envelope.brief);
			const { previous, session } = selectDev(envelope.brief.step, assignments, progress.portable?.infraSession);
			const prior = session.sessionId;
			dispatch.devAction = prior === sessionId ? 'RESUME' : prior ? 'REPLACE' : 'CREATE';
			if (
				envelope.snapshot.clean &&
				previous?.sessionId === sessionId &&
				!previous.cancelled &&
				(await fs.pathExists(path.join(this.attemptDir(key, previous.brief.attemptId), 'receipt.json')))
			) {
				const dir = this.attemptDir(key, attemptId);
				dispatch.deltaPath = path.join(dir, 'delta.json');
				await writeJsonAtomic(
					dispatch.deltaPath,
					codingDelta(previous.brief, envelope.brief, envelope.briefHash, path.join(dir, 'brief.json')),
					0
				);
			}
		}
	}
	private async registerDispatch(key: string, progress: ProgressState, envelope: Envelope, dispatch: Dispatch) {
		const { brief } = envelope;
		const { attemptId, sessionId } = dispatch;
		const { role } = brief;
		const activePath = path.join(this.taskDir(key), 'active-dispatch.json');
		const file = path.join(this.attemptDir(key, attemptId), 'dispatch.json');
		if (
			(await fs.pathExists(file)) ||
			(await fs.pathExists(path.join(this.attemptDir(key, attemptId), 'cancelled.json')))
		)
			throw Error('Attempt already dispatched or cancelled. Build a fresh brief.');
		// Reserve the slot exclusively, but do not expose a worker until its records are complete.
		await writeOnce(activePath, { ...dispatch, registering: true });
		try {
			if (role === 'plan-review' || role === 'branch-review') {
				const last = await this.latestReview(key, progress, role);
				if (last?.result.attemptId !== brief.reviewContext.previousReviewAttemptId)
					throw new Error('Review history changed; build a fresh brief');
			}
			const reviewer = await this.reviewer(key, progress);
			if (reviewer && isReview(role) !== (reviewer.sessionId === sessionId))
				throw new Error(
					isReview(role)
						? `Use the task reviewer session ${reviewer.sessionId}`
						: 'Reviewer cannot serve as another worker role'
				);

			if (
				brief.role === 'branch-review' &&
				brief.reviewBaseSha !== progress.portable!.baseSha &&
				brief.reviewContext.reviewerSessionId !== sessionId
			)
				throw new Error('Reviewer changed. Build a full branch review brief for the replacement.');
			if (role === 'coding') await this.prepareDevDispatch(key, progress, envelope, dispatch);
			else await this.ensureSessionAvailable(key, progress, sessionId, brief);
			if (isReview(role) && !reviewer) {
				await writeOnce(path.join(this.history(key, progress), 'reviewer.json'), {
					sessionId,
					assignedAt: dispatch.dispatchedAt,
					initialAttempt: attemptId,
				} satisfies Reviewer);
			}
			await writeOnce(file, dispatch);
		} catch (error) {
			if (!(await fs.pathExists(file))) await this.releaseRegistration(key, progress, dispatch);
			throw error;
		}
		await writeJsonAtomic(activePath, dispatch);
	}
	private async releaseRegistration(key: string, progress: ProgressState, dispatch: Dispatch) {
		const reviewer = await this.reviewer(key, progress);
		if (reviewer?.initialAttempt === dispatch.attemptId && reviewer.sessionId === dispatch.sessionId)
			await fs.unlink(path.join(this.history(key, progress), 'reviewer.json'));
		await fs.unlink(path.join(this.taskDir(key), 'active-dispatch.json'));
	}
	private assignments(key: string, progress: ProgressState) {
		return readAssignments(this.taskDir(key), progress.portable!.runId);
	}
	private async ensureSessionAvailable(key: string, progress: ProgressState, sessionId: string, next?: RoleBrief) {
		const assignments = await this.assignments(key, progress);
		assertSessionAvailable(assignments, sessionId, progress.portable?.infraSession, next);
		if (next?.role === 'verify' && assignments.some((a) => a.sessionId === sessionId)) {
			const last = assignments[0];
			const previous = await this.checkedReceipt(key, 'verify', undefined, false);
			if (
				last?.brief.attemptId !== previous.attemptId ||
				previous.sessionId !== sessionId ||
				previous.verdict !== 'blocked'
			)
				throw new Error('Only the latest blocked verifier can resume. Use a fresh verifier.');
		}
		return assignments;
	}
	async replaceReviewer(key: string, sessionId: string, reason: string, stopped: boolean, expectedSession?: string) {
		if (!stopped || !sessionId.trim() || !reason.trim())
			throw new Error('Stop the old reviewer and provide a replacement session and reason');
		const { progress } = await this.context(key);
		if (sessionId === progress.portable!.leadSessionId) throw new Error('Reviewer cannot use the lead session');
		if (await this.active(key))
			throw new Error('Finish or cancel the active attempt before replacing the reviewer');
		// The CLI holds the task write lock. Only actual workers publish active-dispatch.json.
		await this.ensureSessionAvailable(key, progress, sessionId);
		const before = await this.reviewer(key, progress);
		if (!before) throw new Error('Dispatch the first reviewer before recording a replacement');
		if (expectedSession !== undefined && before.sessionId !== expectedSession)
			throw new Error('Reviewer changed. Refresh the task before replacing the reviewer.');
		if (before.sessionId === sessionId) throw new Error('Replacement session must be different');
		const after: Reviewer = { sessionId, assignedAt: new Date().toISOString() };
		const history = this.history(key, progress);
		await writeOnce(path.join(history, 'reviewer-transfers', `${randomUUID()}.json`), {
			before,
			after,
			reason,
		});
		await writeJsonAtomic(path.join(history, 'reviewer.json'), after);
		return after;
	}
	async requireActive(key: string, role: 'coding' | 'verify', step?: number) {
		const active = await this.active(key);
		if (!active) throw new Error(`Dispatch ${role} before running this command`);
		const envelope = await this.envelope(key, active.attemptId);
		if (envelope.brief.role !== role || (role === 'coding' && envelope.brief.step?.id !== step))
			throw new Error('Command does not match the active role');
		const { current, progress, plan } = await this.context(key);
		await this.requirePlanPass(key, progress, plan, current, {
			codingBrief: role === 'coding' ? envelope.brief : undefined,
		});
		if (!sameInputs(current, envelope.snapshot))
			throw new Error('Active brief no longer matches the repository or plan');
		if (envelope.brief.role === 'verify' && !matchesCommands(await this.commands(key), envelope.brief.commands))
			throw new Error('Verification commands changed; build a fresh brief');
		return { active, envelope };
	}
	async screenshot(key: string, source: string, name: string, mock = false) {
		const { active } = await this.requireActive(key, 'verify');
		return storeScreenshot(this.attemptDir(key, active.attemptId), key, source, name, mock);
	}
	// Eligibility follows the verified snapshot, not the host session.
	async reusableChecks(key: string, commands: string[]) {
		const { active, envelope } = await this.requireActive(key, 'verify');
		const { current, progress } = await this.context(key);
		if (!current.clean || !sameSnapshot(current, envelope.snapshot)) return;
		const prior = (await this.assignments(key, progress)).find(
			(a) => !a.cancelled && a.brief.attemptId !== active.attemptId
		);
		if (!prior || prior.brief.role !== 'verify') return;
		const dir = this.attemptDir(key, active.attemptId);
		if (await readChecks(dir)) return;
		const result = await this.checkedReceipt(key, 'verify', undefined, false).catch((error) => {
			if (error instanceof AppError && error.code === 'TASK_NOT_VERIFIED') return undefined;
			throw error;
		});
		if (
			result?.role !== 'verify' ||
			result.attemptId !== prior.brief.attemptId ||
			result.verdict !== 'blocked' ||
			result.missingCommands.length
		)
			return;
		const saved = await readChecks(this.attemptDir(key, result.attemptId));
		if (
			!saved ||
			!saved.results.length ||
			!sameSnapshot(current, saved.snapshot) ||
			!matchesCommands(commands, saved.results) ||
			saved.results.some((r) => r.code !== 0)
		)
			return;
		assertCurrentChecks(current, saved, result.commands);
		return { results: saved.results, attemptId: result.attemptId, snapshot: current };
	}
	async recordChecks(
		key: string,
		role: 'coding' | 'verify',
		results: CommandResult[],
		step?: number,
		reused?: { attemptId: string; snapshot: Snapshot }
	) {
		const { active } = await this.requireActive(key, role, step);
		const { current } = await this.context(key);
		const dir = this.attemptDir(key, active.attemptId);
		const file = `checks-${randomUUID()}.json`;
		if (reused && !sameSnapshot(current, reused.snapshot))
			throw new AppError('CHECKS_OUTDATED', 'Workspace changed during verification retry');
		await writeOnce(path.join(dir, file), { results, snapshot: current, reusedFrom: reused?.attemptId });
		await fs.writeJson(path.join(dir, 'latest-check.json'), { file });
	}
	// Recompute at import. A prior receipt never substitutes for checks on the new HEAD.
	async repairEvidence(key: string, explain?: (reason: string) => undefined) {
		const { progress, plan, current } = await this.context(key);
		if (!current.clean || (plan.steps.at(-1)?.origin !== 'fix' && !progress.fixes?.length)) return;
		if (plan.sharedImpacts?.length) return explain?.('计划包含跨步骤共享影响，需重新核对验收项。');
		const sensitive = progress.classification?.signals.some((s) =>
			['sharedComponent', 'apiContractChange', 'permissionChange'].includes(s)
		);
		const last = this.latestReceipt(await this.receipts(key), progress, 'verify');
		if (!last || last.snapshot.headSha === current.headSha || !last.snapshot.clean) return;
		const prior = roleResultSchema.parse(last.result);
		if (
			prior.role !== 'verify' ||
			prior.verdict !== 'pass' ||
			prior.headSha !== last.snapshot.headSha ||
			prior.jiraKey !== key
		)
			return;
		const count = progress.commits.findIndex((c) => c.sha === prior.headSha) + 1;
		const local = current.planHash === last.snapshot.planHash;
		const repairs = local
			? localRepairTail(progress, prior.headSha, current.planHash)
			: coveredRepairs(plan, count, last.snapshot.planHash, this.deps.config.verify.stepCommands)
				? plan.steps.slice(count)
				: [];
		if (!repairs.length) return explain?.('修改超出原计划或缺少通过的局部检查。');
		const { brief, briefHash, snapshot: original } = await this.envelope(key, prior.attemptId);
		if (
			brief.role !== 'verify' ||
			briefHash !== prior.briefHash ||
			!sameSnapshot(original, last.snapshot) ||
			brief.reviewContext.contextVersion !== (await this.contextVersion(key, plan))
		)
			return;
		let files: string[];
		if (local) {
			files = await localRepairFiles(
				this.deps.rootDir,
				progress,
				prior.headSha,
				current.headSha,
				current.planHash
			);
		} else {
			const git = simpleGit(this.deps.rootDir);
			await git.raw(['merge-base', '--is-ancestor', prior.headSha, current.headSha]);
			const changed = await git.raw([
				'diff',
				'--name-only',
				'--no-renames',
				'-z',
				prior.headSha,
				current.headSha,
			]);
			files = changed.split('\0').filter(Boolean);
		}
		if (!files.length) return explain?.('无法核实连续修复记录及实际变更范围。');
		if (sensitive && (!local || !files.every((file) => file.endsWith('.module.css'))))
			return explain?.('涉及共享组件、接口或权限风险，当前变更无法限定为局部样式。');
		const eligible = unaffectedCriteria(plan, repairs, files);
		if (!eligible.length) return explain?.('没有可以隔离的验收项，或文件与验收项的映射不完整。');
		const dir = this.attemptDir(key, prior.attemptId);
		this.validateTrace(brief, prior);
		assertCurrentChecks(last.snapshot, await readChecks(dir), prior.commands);
		await checkScreenshots(dir, prior);
		const acceptance = prior.acceptance?.filter(
			(a) =>
				a.status === 'passed' &&
				a.evidence?.length &&
				eligible.includes(a.id) &&
				(!sensitive || a.evidence.every((e) => e.kind && ['api', 'unit'].includes(e.kind))) &&
				!a.evidence.some((e) => files.some((file) => e.reference.includes(file)))
		);
		if (acceptance?.length)
			return {
				attemptId: prior.attemptId,
				headSha: prior.headSha,
				acceptance,
				receiptPath: path.join(dir, 'receipt.json'),
			};
	}
	private async carryAcceptance(key: string, dir: string, payload: Record<string, unknown>, source?: string) {
		const ids = payload.reuseAcceptanceIds;
		if (ids === undefined) return;
		delete payload.reuseAcceptanceIds;
		if (!Array.isArray(ids) || !ids.length || !Array.isArray(payload.acceptance))
			throw new AppError(
				'INVALID_RESULT',
				'reuseAcceptanceIds needs explicit eligible IDs and a fresh acceptance array.'
			);
		const retry = source ? await this.checkedReceipt(key, 'verify', undefined, false) : undefined;
		const prior = source
			? retry?.role === 'verify' && retry.verdict === 'blocked' && retry.attemptId === source
				? retry
				: undefined
			: await this.repairEvidence(key);
		if (!prior)
			throw new AppError('CHECKS_OUTDATED', 'No eligible prior verification. Recheck the affected criteria.');
		for (const id of ids) {
			const outcome = prior.acceptance?.find((item) => item.id === id);
			if (
				outcome?.status !== 'passed' ||
				!outcome.evidence?.length ||
				payload.acceptance.some((item) => item?.id === id)
			)
				throw new AppError(
					'INVALID_RESULT',
					'Reuse only distinct passed criteria with evidence omitted from the fresh outcomes.'
				);
			for (const evidence of outcome.evidence) {
				const ref = evidence.reference;
				if (ref.startsWith('screenshots/'))
					await retainFile(path.join(this.attemptDir(key, prior.attemptId), ref), path.join(dir, ref));
			}
			const { reusableMethod: _method, ...carried } = outcome;
			payload.acceptance.push(
				source
					? carried
					: {
							...carried,
							evidence: outcome.evidence.map((e) => ({
								...e,
								observation: e.observation + '（复用自 ' + prior.headSha.slice(0, 10) + '）',
							})),
						}
			);
		}
	}
	async acceptFile(key: string, bytes: Buffer) {
		let raw: unknown;
		try {
			raw = JSON.parse(bytes.toString('utf8'));
		} catch {
			throw new AppError('INVALID_RESULT', 'Expected a worker JSON object.');
		}
		if (!raw || typeof raw !== 'object' || !('summary' in raw)) {
			if (raw && typeof raw === 'object' && 'attemptId' in raw && !('reportPath' in raw))
				throw new AppError(
					'INVALID_RESULT',
					'summary: nonempty Chinese summary required. Fill the assigned result template.'
				);
			return this.accept(key, raw);
		}
		const { summary, ...payload } = raw;
		normalizeWorkerFields(payload);
		if (typeof summary !== 'string' || !summary.trim() || !('attemptId' in payload))
			throw new AppError('INVALID_RESULT', 'Return the assigned attemptId and a nonempty summary.');
		const active = await this.active(key);
		if (!active || payload.attemptId !== active.attemptId)
			throw new AppError(
				'DISPATCH_MISMATCH',
				'Use the result from the current attempt. Inspect vibe resume ' + key + ' --json.'
			);
		const { brief, briefHash } = await this.envelope(key, active.attemptId);
		const dir = this.attemptDir(key, active.attemptId);
		const metadata: Record<string, unknown> = {
			contractVersion: brief.contractVersion,
			runId: brief.runId,
			role: brief.role,
			jiraKey: key,
			sessionId: active.sessionId,
			briefHash,
			reportPath: brief.reportPath,
		};
		if (brief.role === 'branch-review') metadata.baseSha = brief.reviewBaseSha;
		if (brief.role === 'branch-review' || brief.role === 'verify') metadata.headSha = brief.repository.headSha;
		if (brief.role === 'coding' || brief.role === 'verify') {
			const saved = await readChecks(dir);
			if (!saved && 'verdict' in payload && payload.verdict === 'pass')
				throw new AppError('CHECKS_OUTDATED', 'Run the assigned CLI checks before returning pass.');
			const checks = saved?.results.map(({ command, code }) => ({ command, code })) ?? [];
			if (brief.role === 'coding')
				Object.assign(metadata, {
					step: brief.step.id,
					handoffPath: path.join(this.taskDir(key), 'logs', 'handoff.md'),
					checks,
					changedFiles: await this.deps.gitService.getDiffFiles(),
				});
			else {
				metadata.commands = checks;
				if ('reuseAcceptanceIds' in payload) {
					if (
						!saved?.results.length ||
						saved.results.some((r) => r.code !== 0) ||
						!sameSnapshot(saved.snapshot, (await this.context(key)).current)
					)
						throw new AppError(
							'CHECKS_OUTDATED',
							'Pass current checks before carrying acceptance evidence.'
						);
					await this.carryAcceptance(key, dir, payload, saved.reusedFrom);
				}
			}
		}
		return this.accept(key, compactResult(payload, metadata, !!brief.acceptanceTrace), { bytes, summary });
	}
	private async dispatchedResult(key: string, raw: unknown) {
		assertValidJiraKey(key, this.deps.config.jira.allowedPrefixes);
		const parsed = roleResultSchema.safeParse(raw);
		if (!parsed.success) throw new AppError('INVALID_RESULT', parsed.error.message);
		const result = parsed.data;
		const active = await this.active(key);
		if (!active || active.attemptId !== result.attemptId || active.sessionId !== result.sessionId)
			throw new AppError('DISPATCH_MISMATCH', 'Result does not match the active dispatch');
		const { progress, plan, current } = await this.context(key);
		const envelope = await this.envelope(key, result.attemptId);
		const brief = envelope.brief;
		if (
			result.jiraKey !== key ||
			result.runId !== progress.portable!.runId ||
			result.role !== brief.role ||
			result.briefHash !== envelope.briefHash ||
			result.reportPath !== brief.reportPath
		)
			throw new AppError('DISPATCH_MISMATCH', 'Result identity does not match its brief');
		if (current.headSha !== brief.repository.headSha || !sameInputs(current, envelope.snapshot))
			throw new Error('Repository or plan changed during the attempt');

		return { key, result, progress, plan, current, envelope, brief, dir: this.attemptDir(key, result.attemptId) };
	}
	private async validateWorkerReport(attempt: DispatchedResult, compact?: CompactReport) {
		const { result, key, progress, plan, current, brief, envelope } = attempt;
		if (!compact && !(await fs.pathExists(result.reportPath)))
			throw new AppError(
				'INVALID_RESULT',
				'Role report is missing. Ask the worker for a compact result with summary.'
			);
		if (!compact && !(await fs.lstat(result.reportPath)).isFile())
			throw new Error('Role report must be a regular file');
		if (result.role !== 'plan-review') {
			await this.requirePlanPass(key, progress, plan, current, {
				codingBrief: result.role === 'coding' ? brief : undefined,
			});
		}
		if (result.role === 'coding' && result.handoffPath !== path.join(this.taskDir(key), 'logs', 'handoff.md'))
			throw new Error('Coding must return the handoff written by vibe code or vibe handoff');
		if (result.role !== 'coding' && (!current.clean || !sameSnapshot(current, envelope.snapshot)))
			throw new Error('Read-only role modified the worktree');
	}
	private async validateReview({ result, brief, key, plan, progress }: DispatchedResult) {
		if (result.role === 'plan-review' || result.role === 'branch-review') {
			if (brief.reviewContext.contextVersion !== (await this.contextVersion(key, plan)))
				throw new Error('Review evidence changed during the attempt');
			const previous = await this.latestReview(key, progress, result.role, result.attemptId);
			const previousFindings = previous?.result.role === result.role ? previous.result.findings : [];
			assertFindings(previousFindings, result.findings, result.resolvedFindingIds);
		}
	}
	private validateTarget({ result, brief, plan, current }: DispatchedResult) {
		if (result.role === 'branch-review') {
			if (
				brief.role !== 'branch-review' ||
				result.baseSha !== brief.reviewBaseSha ||
				result.headSha !== current.headSha
			)
				throw new Error('Review diff endpoints do not match');
			if (result.findings.some((finding) => !plan.steps.some((step) => step.id === finding.step)))
				throw new Error('Finding references an unknown step');
		}
		if (result.role === 'coding' && (brief.role !== 'coding' || result.step !== brief.step.id))
			throw new Error('Coding step mismatch');
		if (result.role === 'verify' && result.headSha !== current.headSha)
			throw new Error('Verification HEAD mismatch');
	}
	private async validatePassingChecks({ result, key, current, dir, progress }: DispatchedResult) {
		if (result.verdict === 'pass' && (result.role === 'coding' || result.role === 'verify')) {
			const reported = result.role === 'coding' ? result.checks : result.commands;
			assertCurrentChecks(current, await readChecks(dir), reported);
			if (result.role === 'verify') {
				await this.requirePass(key, 'branch-review');
				if (!(await this.verificationCurrent(progress, result)))
					throw new Error('Required verification commands changed');
			}
			if (result.role === 'coding') {
				const changed = (await this.deps.gitService.getDiffFiles()).sort();
				if (JSON.stringify(changed) !== JSON.stringify([...result.changedFiles].sort()))
					throw new Error('Changed files do not match Git');
				if (!(await fs.pathExists(result.handoffPath))) throw new Error('Handoff artifact is missing');
			}
		}
	}
	private async retainResult({ dir, result, current }: DispatchedResult, compact?: CompactReport) {
		if (compact) {
			await retainBytes(compact.bytes, path.join(dir, 'worker-result.json'));
			await retainBytes(
				Buffer.from('# ' + result.role + ' · ' + result.verdict + '\n\n' + compact.summary + '\n'),
				result.reportPath
			);
		}
		await retainFile(result.reportPath, path.join(dir, 'accepted-report.md'));
		if (result.role === 'coding' && (await fs.pathExists(result.handoffPath)))
			await retainFile(result.handoffPath, path.join(dir, 'accepted-handoff.md'));
		const receiptPath = path.join(dir, 'receipt.json');
		if (await fs.pathExists(receiptPath)) {
			const saved = (await fs.readJson(receiptPath)) as Receipt;
			if (JSON.stringify(saved.result) !== JSON.stringify(result) || !sameSnapshot(saved.snapshot, current))
				throw new Error('Attempt already has a different result');
		} else {
			await writeOnce(receiptPath, {
				result,
				snapshot: current,
				acceptedAt: new Date().toISOString(),
			} satisfies Receipt);
		}

		return receiptPath;
	}
	private async publishTrace(
		{ key, brief, dir, current, progress }: DispatchedResult,
		trace: NonNullable<ReturnType<PortableWorkflow['validateTrace']>>
	) {
		const { criteria, result } = trace;
		const planTrace = renderPlanTrace(brief);
		const traceReport = `# Acceptance trace · ${result.role}\n\nAttempt: ${result.attemptId}\n\nRevision: \`${current.headSha}\`\n\n${renderAcceptanceOutcomes(criteria, result.acceptance ?? [])}\n${planTrace ? `\n${planTrace}\n` : ''}`;
		await retainBytes(Buffer.from(traceReport), path.join(dir, 'acceptance.md'));
		if (result.role === 'verify') {
			await this.deps.taskStore.writeReport(key, 'acceptance.md', traceReport);
			const status = result.verdict === 'pass' ? 'pr_ready' : 'failed';
			if (progress.status !== status) {
				assertTaskTransition(progress.status, status);
				await this.deps.taskStore.saveProgress(key, {
					...progress,
					status,
					lastError: status === 'failed' ? `Acceptance verification ${result.verdict}.` : undefined,
					statusHistory: [...(progress.statusHistory ?? []), { status, at: new Date().toISOString() }],
				});
			}
		}
		if (result.role === 'branch-review') {
			await retainBytes(
				Buffer.from(renderBranchReviewEvidence(result)),
				path.join(dir, 'branch-review-evidence.md')
			);
		}
	}
	private async publishPlanReview({ result, key, dir, progress }: DispatchedResult) {
		if (result.role === 'plan-review') {
			await this.deps.taskStore.writeReport(
				key,
				'review.md',
				await fs.readFile(path.join(dir, 'accepted-report.md'), 'utf8')
			);
			if (result.verdict === 'pass' && ['planned', 'reviewing'].includes(progress.status)) {
				const statusHistory = [...(progress.statusHistory ?? [])];
				const at = new Date().toISOString();
				if (progress.status === 'planned') {
					assertTaskTransition('planned', 'reviewing');
					statusHistory.push({ status: 'reviewing', at });
				}
				assertTaskTransition('reviewing', 'plan_approved');
				statusHistory.push({ status: 'plan_approved', at });
				await this.deps.taskStore.saveProgress(key, { ...progress, status: 'plan_approved', statusHistory });
			}
		}
	}
	async accept(key: string, raw: unknown, compact?: CompactReport) {
		const attempt = await this.dispatchedResult(key, raw);
		const { brief, result } = attempt;
		await this.validateWorkerReport(attempt, compact);
		await this.validateReview(attempt);
		const trace = this.validateTrace(brief, result);
		this.validateTarget(attempt);
		await this.validatePassingChecks(attempt);
		await checkScreenshots(attempt.dir, result);

		// Keep the active dispatch until its receipt and all derived reports are durable.
		const receiptPath = await this.retainResult(attempt, compact);
		if (trace) await this.publishTrace(attempt, trace);
		await this.publishPlanReview(attempt);
		await fs.remove(path.join(this.taskDir(key), 'active-dispatch.json'));
		if (trace && result.role === 'verify' && result.verdict === 'pass') {
			try {
				const results = await this.runResults(key, result.runId);
				await learnDelivery(this.deps, attempt.progress, attempt.plan, results, result);
			} catch {
				await this.deps.taskStore
					.appendLog(
						key,
						'learn.log',
						'Automatic learning unavailable. Retry with vibe learn after delivery.'
					)
					.catch(() => undefined);
			}
		} else await observeStage(this.deps, key, result);
		return { accepted: true, verdict: result.verdict, receiptPath };
	}
	async requirePass(key: string, role: 'coding' | 'branch-review' | 'verify', step?: number) {
		return this.checkedReceipt(key, role, step, true);
	}

	async failedRepairCriteria(key: string, progress: ProgressState, plan: ExecutionPlan) {
		const current = await snapshot(this.deps.rootDir, progress, plan);
		const receipts = await this.receipts(key);
		requireDecisions(progress, plan);
		await this.requirePlanPass(key, progress, plan, current, { receipts });
		const branch = this.latestReceipt(receipts, progress, 'branch-review');
		if (!branch || !sameSnapshot(current, branch.snapshot)) return [];
		const result = branch.result.verdict === 'pass' ? this.latestReceipt(receipts, progress, 'verify') : branch;
		if (result && result.acceptedAt < branch.acceptedAt) return [];
		if (!result || !sameSnapshot(current, result.snapshot)) return [];
		if (!('acceptance' in result.result)) return [];
		const { acceptance } = result.result;
		return (
			acceptance
				?.filter((a) => a.status === 'failed' && plan.acceptanceCriteria?.some((c) => c.id === a.id))
				.map((a) => a.id) ?? []
		);
	}
	// Pending repair steps do not change the already reviewed tree. Check the
	// receipt against the committed prefix, never against a different HEAD.
	async repairReview(key: string) {
		const { progress, plan, current } = await this.context(key);
		const committed = { ...plan, steps: plan.steps.filter((step) => step.status === 'committed') };
		return this.checkedReceipt(key, 'branch-review', undefined, false, {
			progress,
			plan: committed,
			current: { ...current, planHash: planVersion(committed) },
		});
	}
	/** Share a single read snapshot, while allowing either role to have stale evidence. */
	async currentOutcomes(key: string) {
		const context = await this.context(key);
		const receipts = await this.receipts(key);
		if (context.progress.fixes?.some((f) => !f.sha)) return { 'branch-review': undefined, 'verify': undefined };
		const inspect = (role: 'branch-review' | 'verify') =>
			this.checkedReceipt(key, role, undefined, false, context, receipts).catch(() => undefined);
		return { 'branch-review': await inspect('branch-review'), 'verify': await inspect('verify') };
	}

	// A later commit needs review but cannot invalidate a completed delivery in read-only views.
	async recordedDelivery(key: string, progress: ProgressState, plan: ExecutionPlan) {
		if (
			progress.status !== 'pr_ready' ||
			!progress.portable ||
			progress.fixes?.some((f) => !f.sha) ||
			plan.steps.some((s) => s.status !== 'committed')
		)
			return;
		const receipts = await this.receipts(key);
		const review = this.latestReceipt(receipts, progress, 'branch-review');
		const verification = this.latestReceipt(receipts, progress, 'verify');
		if (
			!review ||
			!verification ||
			review.acceptedAt > verification.acceptedAt ||
			!review.snapshot.clean ||
			!verification.snapshot.clean ||
			!sameSnapshot(review.snapshot, verification.snapshot) ||
			verification.snapshot.planHash !== planVersion(plan)
		)
			return;
		const head = verification.snapshot.headSha;
		const git = simpleGit(this.deps.rootDir);
		const branchHead = (
			await git.raw(['show-ref', '--verify', '--hash', '--', 'refs/heads/' + progress.branch])
		).trim();
		const needsReview = branchHead !== head;
		if (!needsReview && (await git.branchLocal()).current === progress.branch) return;
		const inspect = async (role: 'branch-review' | 'verify', receipt: Receipt) => {
			const result = roleResultSchema.parse(receipt.result);
			const { brief, briefHash, snapshot: original } = await this.envelope(key, result.attemptId);
			if (
				result.role !== role ||
				result.verdict !== 'pass' ||
				result.jiraKey !== key ||
				result.headSha !== head ||
				brief.role !== role ||
				brief.runId !== result.runId ||
				briefHash !== result.briefHash ||
				!sameSnapshot(original, receipt.snapshot) ||
				brief.reviewContext.issueVersion !== (await requirementVersion(this.taskDir(key)))
			)
				return;
			this.validateTrace(brief, result);
			await checkScreenshots(this.attemptDir(key, result.attemptId), result);
			return result;
		};
		const reviewed = await inspect('branch-review', review);
		const verified = await inspect('verify', verification);
		if (!reviewed || !verified) return;
		return { 'branch-review': reviewed, 'verify': verified, needsReview };
	}
	private latestReceipt(receipts: Receipt[], progress: ProgressState, role: WorkerRole, step?: number) {
		return receipts.find(
			({ result }) =>
				result.runId === progress.portable!.runId &&
				result.role === role &&
				(result.role !== 'coding' || result.step === step)
		);
	}
	private async checkedReceipt(
		key: string,
		role: 'coding' | 'branch-review' | 'verify',
		step: number | undefined,
		passing: boolean,
		context?: { current: Snapshot; progress: ProgressState; plan: ExecutionPlan },
		history?: Receipt[]
	) {
		const { current, progress, plan } = context ?? (await this.context(key));
		if (passing && progress.fixes?.some((f) => !f.sha)) throw new Error('Finish pending repairs first');
		const receipts = history ?? (await this.receipts(key));
		if (role !== 'coding') await this.requirePlanPass(key, progress, plan, current, { receipts });
		const latest = this.latestReceipt(receipts, progress, role, step);
		if (!latest || (passing && latest.result.verdict !== 'pass') || !sameSnapshot(current, latest.snapshot))
			throw new AppError(
				role === 'branch-review'
					? 'CODE_REVIEW_NOT_PASSED'
					: role === 'coding'
						? 'STEP_NOT_CHECKED'
						: 'TASK_NOT_VERIFIED',
				`A current passing ${role} result is required. Build a brief, dispatch the role and accept its result.`
			);
		const result = roleResultSchema.parse(latest.result);
		const { brief } = await this.envelope(key, latest.result.attemptId);
		if (role === 'coding') {
			await this.requirePlanPass(key, progress, plan, current, { codingBrief: brief, receipts });
		} else if (brief.reviewContext.contextVersion !== (await this.contextVersion(key, plan))) {
			throw new AppError(
				role === 'verify' ? 'TASK_NOT_VERIFIED' : 'CODE_REVIEW_NOT_PASSED',
				`Current ${role} evidence changed`
			);
		}
		this.validateTrace(brief, result);
		if (passing && result.role === 'verify' && !(await this.verificationCurrent(progress, result)))
			throw new AppError(
				'TASK_NOT_VERIFIED',
				'Required verification commands changed. Repeat final verification.'
			);
		await checkScreenshots(this.attemptDir(key, result.attemptId), result);
		return result;
	}
	receiptReader(key: string) {
		let pending: Promise<Receipt[]> | undefined;
		return () => (pending ??= this.receipts(key));
	}
	async runResults(key: string, runId: string, readReceipts = this.receiptReader(key)) {
		return (await readReceipts()).map((r) => r.result).filter((r) => r.runId === runId && r.jiraKey === key);
	}
	private async receipts(key: string) {
		const receipts: Receipt[] = [];
		const attempts = path.join(this.taskDir(key), 'attempts');
		for (const id of (await fs.pathExists(attempts)) ? await fs.readdir(attempts) : []) {
			const file = path.join(attempts, id, 'receipt.json');
			if (await fs.pathExists(file)) receipts.push((await fs.readJson(file)) as Receipt);
		}
		return receipts.sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt));
	}
	// A complete failed review can narrow the diff, never authorize delivery.
	private async reviewBase(
		key: string,
		{ plan, current, progress }: Awaited<ReturnType<PortableWorkflow['context']>>,
		previous: Receipt | undefined,
		reviewer: string | undefined,
		contextVersion: string
	) {
		const base = progress.portable!.baseSha;
		if (
			!previous ||
			previous.result.role !== 'branch-review' ||
			previous.snapshot.contextHash !== current.contextHash
		)
			return base;
		const result = previous.result;
		if (
			result.sessionId !== reviewer ||
			result.headSha === current.headSha ||
			result.unreviewed?.length !== 0 ||
			!result.checked?.length
		)
			return base;
		const { brief, briefHash, snapshot } = await this.envelope(key, result.attemptId);
		if (
			briefHash !== result.briefHash ||
			!sameSnapshot(snapshot, previous.snapshot) ||
			brief.role !== 'branch-review' ||
			(brief.reviewContext.contextVersion !== contextVersion &&
				brief.reviewContext.contextVersion !== (await this.contextVersion(key, plan)))
		)
			return base;
		if (current.planHash === previous.snapshot.planHash) {
			if (
				result.verdict !== 'pass' ||
				!current.clean ||
				!previous.snapshot.clean ||
				result.headSha !== previous.snapshot.headSha
			)
				return base;
			const files = await localRepairFiles(
				this.deps.rootDir,
				progress,
				result.headSha,
				current.headSha,
				current.planHash
			).catch(() => []);
			return files.length ? result.headSha : base;
		}
		if (!coveredRepairs(plan, brief.steps.length, previous.snapshot.planHash, this.deps.config.verify.stepCommands))
			return base;
		if (result.verdict !== 'pass') {
			const linked = new Set(
				plan.steps
					.slice(brief.steps.length)
					.flatMap((s) => (s.reviewSource?.attemptId === result.attemptId ? s.reviewSource.findingIds : []))
			);
			if (
				result.verdict !== 'fail' ||
				!result.findings.length ||
				result.findings.some((f) => !f.id || !linked.has(f.id)) ||
				!result.acceptance?.length ||
				result.acceptance.some((a) => a.status === 'blocked' || a.status === 'not-covered')
			)
				return base;
		}
		try {
			await simpleGit(this.deps.rootDir).raw(['merge-base', '--is-ancestor', result.headSha, 'HEAD']);
			return result.headSha;
		} catch {
			return base;
		}
	}
	async cancel(key: string, stopped: boolean, reason?: string) {
		if (!stopped) throw new Error('Stop the native worker first, then pass --stopped');
		const file = path.join(this.taskDir(key), 'active-dispatch.json');
		if (await fs.pathExists(file)) {
			const stat = await fs.lstat(file);
			if (!stat.isFile()) throw new Error('Invalid dispatch record');
			if (stat.size === 0 && stat.nlink === 1) {
				await fs.unlink(file);
				return { cancelled: null, clearedEmptyRegistration: true };
			}
		}
		const active = await this.active(key, true);
		if (!active) throw new Error('No active dispatch');
		if (
			active.registering &&
			!(await fs.pathExists(path.join(this.attemptDir(key, active.attemptId), 'dispatch.json')))
		) {
			const progress = await this.deps.taskStore.loadProgress(key);
			if (!progress?.portable) throw new Error('Missing portable run');
			await this.releaseRegistration(key, progress, active);
			return { cancelled: active.attemptId, clearedRegistration: true };
		}
		await writeOnce(path.join(this.attemptDir(key, active.attemptId), 'cancelled.json'), {
			...active,
			snapshot: await this.context(key)
				.then((c) => c.current)
				.catch(() => undefined),
			stoppedAt: new Date().toISOString(),
			reason,
		});
		await fs.unlink(file);
		return { cancelled: active.attemptId };
	}
	async deliveryTodoBlocker(
		progress: ProgressState,
		plan: ExecutionPlan,
		receipts = this.receiptReader(progress.jiraKey)
	) {
		const dir = this.taskDir(progress.jiraKey);
		const runId = progress.portable?.runId ?? progress.runId;
		if (!runId) return;
		const reports = (await receipts()).flatMap(({ result, acceptedAt }) =>
			result.runId === runId && result.jiraKey === progress.jiraKey
				? (result.deviations ?? []).map((item) => ({ item, stage: result.role, at: acceptedAt }))
				: []
		);
		return todoBlocker(await taskTodos(dir, runId, plan.spec, reports).catch(() => undefined));
	}
	async draftAction(
		progress: ProgressState,
		plan: ExecutionPlan,
		verified: Extract<RoleResult, { role: 'verify' }>
	): Promise<NextAction> {
		const key = progress.jiraKey;
		const file = path.join(this.taskDir(key), 'reports', 'pr.md');
		const generate = { actionKind: 'pr', nextAction: 'vibe pr ' + key } as const;
		const issue = await this.deps.taskStore.loadIssue(key);
		if (!issue) throw new AppError('STATE_CORRUPTED', 'Missing task issue');
		const expected = await buildDraft(this.deps, { issue, plan, progress }, verified);
		const state = await draftState(file, expected);
		if (state === 'missing' || state === 'stale') return generate;
		if (state === 'modified') return { actionKind: 'recover', nextAction: draftWarning };
		return { actionKind: 'delivery', nextAction: '本地 PR 草稿已就绪，汇报交付结果和验收证据。未经授权不要发布。' };
	}
	async activeAction(key: string): Promise<NextAction | undefined> {
		const active = await this.activeBrief(key);
		if (active) {
			if (active.registering)
				return { actionKind: 'recover', nextAction: this.registrationRecovery(key, active) };
			if (active.resultDraftAvailable)
				return {
					actionKind: 'recover',
					nextAction:
						'Inspect the saved resultDraftPath for this active attempt. If complete, import the exact worker result with vibe ' +
						(active.role === 'coding' ? 'finish' : 'result') +
						' ' +
						key +
						' --from "' +
						active.resultDraftPath +
						'". For an invalid draft, request a correction from the assigned worker. Do not redispatch or fabricate a result.',
				};
			return waitAction(key, active.sessionId, active.role);
		}
	}
	async nextAction(key: string, receipts = this.receiptReader(key)): Promise<NextAction> {
		const saved = await this.deps.taskStore.loadProgress(key);
		if (saved?.portable) {
			const fix = saved.fixes?.find((f) => !f.sha);
			if (fix && saved.status !== 'aborted')
				return {
					actionKind: 'repair',
					nextAction: [
						fix.id,
						fix.description,
						...fix.expectedFiles,
						'Lead or existing Dev: repair only these files, self-review, then vibe fix ' +
							key +
							' --finish ' +
							fix.id +
							' --note "<Chinese verification evidence>"',
					].join('\n'),
				};
			const intent = await readCommitIntent(this.commitIntentPath(key, saved));
			if (intent) return { actionKind: 'commit', nextAction: `vibe commit ${key} --step ${intent.step}` };
		}
		const active = await this.activeAction(key);
		if (active) return active;
		const context = await this.context(key);
		const { progress, plan, current } = context;

		let verification: Extract<RoleResult, { role: 'verify' }> | undefined;
		const action = await chooseAction(progress, plan, current.clean, {
			check: async (role, step) => {
				const records = await receipts();
				if (role === 'plan-review')
					return this.requirePlanPass(key, progress, plan, current, { receipts: records });
				const result = await this.checkedReceipt(key, role, step, true, context, records);
				if (result.role === 'verify') verification = result;
			},
			failure: async (role, step) => {
				const last = this.latestReceipt(await receipts(), progress, role, step);
				if (!last || !sameSnapshot(current, last.snapshot) || last.result.verdict === 'pass') return;
				const { result } = last;
				const { brief } = await this.envelope(key, result.attemptId);
				if (brief.reviewContext.contextVersion !== (await this.contextVersion(key, plan))) return;
				return {
					verifier:
						role === 'verify' &&
						result.verdict === 'blocked' &&
						(await this.assignments(key, progress))[0]?.brief.attemptId === result.attemptId
							? result.sessionId
							: undefined,
					blocked: result.verdict === 'blocked',
					findingIds:
						result.role === 'branch-review'
							? result.findings.flatMap((f) => (f.id ? [f.id] : []))
							: undefined,
					questions: result.openQuestions,
					reason:
						('findings' in result && result.findings[0]?.problem) ||
						('acceptance' in result && result.acceptance?.find((item) => item.reason)?.reason) ||
						undefined,
					evidence: path.join(this.attemptDir(key, result.attemptId), 'receipt.json'),
				};
			},
			takeover: () => this.takeover(key, context),
			devSession: async (step) =>
				selectDev(step, await this.assignments(key, progress), progress.portable?.infraSession).session,
		});
		if (action.actionKind !== 'pr' || !verification) return action;
		const blocker = await this.deliveryTodoBlocker(progress, plan, receipts);
		if (blocker) return { actionKind: 'recover', blocker, nextAction: blocker };
		return this.draftAction(progress, plan, verification);
	}
}
