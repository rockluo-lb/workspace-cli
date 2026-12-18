import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { requireDecisions } from '../approval/decision.js';
import { briefSchema, type RoleBrief } from '../contracts/brief-schema.js';
import { devOwner } from '../contracts/dev.js';
import { roleResultSchema, type RoleResult } from '../contracts/role-result-schema.js';
import { otherStepFiles } from '../orchestrator/plan-state.js';
import { renderPlanTrace, validatePlanTrace } from '../planning/plan-trace.js';
import { loadProjectRules } from '../repo/project-rules.js';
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
import { assertTaskTransition } from '../state/state-machine.js';
import {
	renderAcceptanceOutcomes,
	renderBranchReviewEvidence,
	validateAcceptancePlan,
	validateAcceptanceResult,
	validateBranchReviewEvidence,
} from './acceptance.js';
import {
	hash,
	retainBytes,
	retainFile,
	sameInputs,
	sameSnapshot,
	snapshot,
	writeOnce,
	type Snapshot,
} from './artifacts.js';
import { assembleBrief, renderPortableBrief } from './brief.js';
import { readCommitIntent } from './checked-commit.js';
import { verificationCommands } from './verification.js';

const isReview = (role: RoleBrief['role']) => role === 'plan-review' || role === 'branch-review';

// Only the delivery payload is reduced. Receipts always bind to the full brief.
function codingDelta(previous: RoleBrief, current: RoleBrief, briefHash: string) {
	const old = new Map(Object.entries(previous));
	const changed = Object.fromEntries(
		Object.entries(current).filter(
			([key, value]) =>
				!['handoff', 'contextSources'].includes(key) && JSON.stringify(value) !== JSON.stringify(old.get(key))
		)
	);
	const sources = new Set(previous.contextSources.map((s) => JSON.stringify(s)));
	const handoff = new Set(previous.handoff.map((h) => JSON.stringify(h)));
	return {
		previousAttemptId: previous.attemptId,
		briefHash,
		attemptId: current.attemptId,
		role: current.role,
		step: current.step,
		removed: Object.keys(previous).filter((k) => !Object.hasOwn(current, k)),
		...changed,
		changedSources: current.contextSources.filter((s) => !sources.has(JSON.stringify(s))),
		removedSourceIds: previous.contextSources
			.filter((s) => !current.contextSources.some((c) => c.id === s.id))
			.map((s) => s.id),
		updatedHandoffs: current.handoff.filter((h) => !handoff.has(JSON.stringify(h))),
		removedHandoffIds: previous.handoff
			.filter((h) => !current.handoff.some((c) => c.sourceId === h.sourceId))
			.map((h) => h.sourceId),
	};
}
export function dispatchAction(
	key: string,
	...[actionKind, stepId]: ['coding', number] | ['plan-review' | 'branch-review' | 'verify']
) {
	const step = actionKind === 'coding' ? ` --step ${stepId}` : '';
	return {
		actionKind,
		nextAction: `vibe dispatch ${key} --role ${actionKind}${step} --session <worker-id>`,
	} as const;
}

function canStartCoding(progress: ProgressState, plan: ExecutionPlan, stepId: number | undefined) {
	if (progress.status === 'plan_approved' || progress.status === 'coding') return true;
	return (
		progress.status === 'failed' &&
		progress.currentStep === stepId &&
		plan.steps.some((step) => step.id === stepId && step.status === 'failed')
	);
}

interface Reviewer {
	sessionId: string;
	assignedAt: string;
}

interface Envelope {
	brief: RoleBrief;
	briefHash: string;
	snapshot: Snapshot;
}
interface Dispatch {
	devAction?: 'CREATE' | 'RESUME' | 'REPLACE';
	deltaPath?: string;
	attemptId: string;
	sessionId: string;
	leadSessionId: string;
	/** Start of the worker's run; with the receipt or cancellation time it gives agent execution time. */
	dispatchedAt: string;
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
		if (role === 'verify') return { owner: 'verify', action: 'CREATE' };
		if (role !== 'plan-review' && role !== 'branch-review') return;
		const reviewer = await this.reviewer(key, progress);
		return reviewer
			? { owner: 'reviewer', action: 'RESUME', sessionId: reviewer.sessionId }
			: { owner: 'reviewer', action: 'CREATE' };
	}
	async archivePlan(key: string, progress: ProgressState, plan: ExecutionPlan, markdown: string) {
		const dir = path.join(this.history(key, progress), 'plans', hash(JSON.stringify(plan)));
		await retainBytes(Buffer.from(`${JSON.stringify(plan, null, 2)}\n`), path.join(dir, 'plan.json'));
		await retainBytes(Buffer.from(markdown), path.join(dir, 'plan.md'));
		return path.join(dir, 'plan.json');
	}
	async archivePlanCheck(key: string, progress: ProgressState, content: string) {
		const { current } = await this.context(key);
		const dir = path.join(this.history(key, progress), 'plan-checks', current.planHash);
		const file = path.join(dir, `${hash(content)}.md`);
		await retainBytes(Buffer.from(content), file);
		await writeJsonAtomic(path.join(dir, 'latest.json'), { file });
	}
	private async contextVersion(key: string, plan: ExecutionPlan) {
		const ruleFiles = plan.steps.flatMap((step) => step.expectedFiles);
		const rules = await loadProjectRules(this.deps.rootDir, ruleFiles);
		const inputs = [await this.issueVersion(key), rules];
		if (plan.spec) inputs.push(JSON.stringify(plan.spec));
		return hash(
			JSON.stringify(
				plan.requirementRevisions?.length || plan.sharedImpacts?.length
					? [...inputs, plan.requirementRevisions, plan.sharedImpacts]
					: inputs
			)
		);
	}
	private async issueVersion(key: string) {
		return hash(await fs.readFile(path.join(this.taskDir(key), 'issue-import.json')));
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
	private async requirePlanPass(
		key: string,
		progress: ProgressState,
		plan: ExecutionPlan,
		current: Snapshot,
		options?: { codingBrief?: RoleBrief; receipts?: Receipt[] }
	) {
		const latest = await this.latestReview(key, progress, 'plan-review', undefined, options?.receipts);
		if (!latest || latest.result.verdict !== 'pass' || current.planHash !== latest.snapshot.planHash)
			throw new AppError(
				'PLAN_NOT_APPROVED',
				`Dispatch plan-review for the current plan: ${dispatchAction(key, 'plan-review').nextAction}`
			);
		const { brief } = await this.envelope(key, latest.result.attemptId);
		this.validateTrace(brief, latest.result);
		const contextVersion =
			options?.codingBrief?.reviewContext.contextVersion ?? (await this.contextVersion(key, plan));
		if (
			brief.reviewContext.contextVersion !== contextVersion ||
			brief.reviewContext.issueVersion !== (await this.issueVersion(key))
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
		for (const source of brief.contextSources) {
			if (hash(await fs.readFile(source.snapshotPath)) !== source.contentHash)
				throw new Error(`Source changed: ${source.reference}`);
		}
		return { ...envelope, brief };
	}
	async activeBrief(key: string) {
		const active = await this.active(key);
		if (!active) return;
		const { brief, briefHash } = await this.envelope(key, active.attemptId);
		const dir = this.attemptDir(key, active.attemptId);
		return {
			...active,
			role: brief.role,
			step: brief.role === 'coding' ? brief.step.id : undefined,
			briefHash,
			jsonPath: path.join(dir, 'brief.json'),
			reportPath: path.join(dir, 'brief.md'),
			resultReportPath: brief.reportPath,
		};
	}
	private async active(key: string): Promise<Dispatch | null> {
		const file = path.join(this.taskDir(key), 'active-dispatch.json');
		if (!(await fs.pathExists(file))) return null;
		const content = await fs.readFile(file, 'utf8');
		if (!content.trim()) throw new Error('A dispatch or reviewer replacement is being registered');
		return JSON.parse(content) as Dispatch;
	}
	async ensureIdle(key: string, completingCommit = false) {
		if (await this.active(key)) throw new Error('Wait for the active worker result before a lead mutation');
		const progress = await this.deps.taskStore.loadProgress(key);
		if (!completingCommit && progress?.portable) {
			const intent = await readCommitIntent(this.commitIntentPath(key, progress));
			if (intent) throw new Error(`Complete the checked commit first: vibe commit ${key} --step ${intent.step}`);
		}
	}
	async commands(key: string) {
		const { progress } = await this.context(key);
		return verificationCommands(this.deps, key, progress);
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
	async buildBrief(key: string, options: BriefOptions) {
		const { progress, plan, current } = await this.context(key);
		await this.ensureIdle(key);
		if (options.takeover !== undefined) {
			const prior = current.clean ? undefined : await this.takeover(key, { progress, plan, current });
			if (
				!prior ||
				options.role !== 'coding' ||
				prior.id !== options.takeover ||
				prior.step.id !== options.stepId
			)
				throw Error('Cannot take over changed or unrelated work. Preserve edits and inspect the diff.');
			options = {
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
		} else if (!current.clean) throw new Error('Start each portable attempt from a clean worktree');
		validateAcceptancePlan(plan);
		validatePlanTrace(plan);
		if (options.role !== 'lead') requireDecisions(progress, plan);
		if (options.role !== 'plan-review' && options.role !== 'lead')
			await this.requirePlanPass(key, progress, plan, current);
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
		if (options.role === 'verify') await this.requirePass(key, 'branch-review');
		const issue = await this.deps.taskStore.loadIssue(key);
		if (!issue) throw new Error('Issue is missing');
		const attemptId = randomUUID();
		const dir = this.attemptDir(key, attemptId);
		await fs.ensureDir(dir);
		const history = this.history(key, progress);
		const reviewerSessionId = isReview(options.role) ? (await this.reviewer(key, progress))?.sessionId : undefined;
		const previous =
			options.role === 'plan-review' || options.role === 'branch-review'
				? await this.latestReview(key, progress, options.role)
				: undefined;
		const planCheck = path.join(history, 'plan-checks', current.planHash, 'latest.json');
		const brief = await assembleBrief({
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
				contextVersion: await this.contextVersion(key, plan),
				issueVersion: await this.issueVersion(key),
				reviewerSessionId,
				previousReviewAttemptId: previous?.result.attemptId,
				previousReviewPath:
					previous && path.join(this.attemptDir(key, previous.result.attemptId), 'receipt.json'),
			},
			planPath:
				options.role === 'plan-review'
					? await this.archivePlan(key, progress, plan, this.deps.planner.render(plan))
					: undefined,
			checkReportPath:
				options.role === 'plan-review' && (await fs.pathExists(planCheck))
					? ((await fs.readJson(planCheck)) as { file: string }).file
					: undefined,
			reviewBaseSha: options.role === 'branch-review' ? await this.reviewBase(key, progress, current) : undefined,
		});
		await writeOnce(path.join(dir, 'brief.json'), brief);
		const briefHash = hash(await fs.readFile(path.join(dir, 'brief.json')));
		await writeOnce(path.join(dir, 'envelope.json'), { briefHash, snapshot: current });
		await fs.writeFile(path.join(dir, 'brief.md'), renderPortableBrief(brief), { flag: 'wx' });
		return {
			jiraKey: key,
			role: options.role,
			stepId: options.stepId,
			attemptId,
			reviewerSessionId,
			briefHash,
			jsonPath: path.join(dir, 'brief.json'),
			reportPath: path.join(dir, 'brief.md'),
			resultReportPath: brief.reportPath,
			appliedRules: brief.rules.map((rule) => rule.sourceId),
		};
	}
	async dispatch(key: string, attemptId: string, sessionId: string) {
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
		const activePath = path.join(this.taskDir(key), 'active-dispatch.json');
		if (envelope.brief.role === 'coding') {
			if (await this.active(key)) throw Error('Wait for the active worker result before another dispatch');
			const previous = await this.ensureSessionAvailable(key, progress, sessionId, envelope.brief);
			const research = devOwner(envelope.brief.step) === 'infra' ? progress.portable?.infraSession : undefined;
			const prior = previous?.sessionId ?? research;
			dispatch.devAction = prior === sessionId ? 'RESUME' : prior ? 'REPLACE' : 'CREATE';
			if (
				current.clean &&
				previous?.sessionId === sessionId &&
				!previous.cancelled &&
				(await fs.pathExists(path.join(this.attemptDir(key, previous.brief.attemptId), 'receipt.json')))
			) {
				dispatch.deltaPath = path.join(this.attemptDir(key, attemptId), 'delta.json');
				await writeJsonAtomic(
					dispatch.deltaPath,
					codingDelta(previous.brief, envelope.brief, envelope.briefHash)
				);
			}
		}
		await writeOnce(activePath, dispatch);
		try {
			if (role === 'plan-review' || role === 'branch-review') {
				const last = await this.latestReview(key, progress, role);
				if (last?.result.attemptId !== envelope.brief.reviewContext.previousReviewAttemptId)
					throw new Error('Review history changed; build a fresh brief');
			}
			const reviewer = await this.reviewer(key, progress);
			if (reviewer && isReview(role) !== (reviewer.sessionId === sessionId))
				throw new Error(
					isReview(role)
						? `Use the task reviewer session ${reviewer.sessionId}`
						: 'Reviewer cannot serve as another worker role'
				);

			if (role !== 'coding') await this.ensureSessionAvailable(key, progress, sessionId, envelope.brief);
			if (isReview(role) && !reviewer) {
				await writeOnce(path.join(this.history(key, progress), 'reviewer.json'), {
					sessionId,
					assignedAt: dispatch.dispatchedAt,
				} satisfies Reviewer);
			}
			await writeOnce(path.join(this.attemptDir(key, attemptId), 'dispatch.json'), dispatch);
		} catch (error) {
			await fs.remove(activePath);
			throw error;
		}
		return dispatch;
	}
	private async assignments(key: string, progress: ProgressState) {
		const attempts = path.join(this.taskDir(key), 'attempts');
		const entries: { sessionId: string; dispatchedAt: string; brief: RoleBrief; cancelled: boolean }[] = [];
		for (const id of await fs.readdir(attempts)) {
			const dir = path.join(attempts, id);
			const file = path.join(dir, 'dispatch.json');
			if (!(await fs.pathExists(file))) continue;
			const { sessionId, dispatchedAt } = (await fs.readJson(file)) as Dispatch;
			const raw = await fs.readFile(path.join(dir, 'brief.json'), 'utf8');
			if (hash(raw) !== (await fs.readJson(path.join(dir, 'envelope.json'))).briefHash)
				throw Error('Brief content changed after assembly');
			const brief = briefSchema.parse(JSON.parse(raw));
			if (brief.runId !== progress.portable!.runId) continue;
			entries.push({
				sessionId,
				dispatchedAt,
				brief,
				cancelled: await fs.pathExists(path.join(dir, 'cancelled.json')),
			});
		}
		return entries.sort((a, b) => b.dispatchedAt.localeCompare(a.dispatchedAt));
	}
	private async ensureSessionAvailable(key: string, progress: ProgressState, sessionId: string, next?: RoleBrief) {
		if (
			progress.portable?.infraSession === sessionId &&
			(next?.role !== 'coding' || devOwner(next.step) !== 'infra')
		)
			throw Error('Infrastructure research session is reserved for infra');
		const assignments = await this.assignments(key, progress);
		for (const entry of assignments) {
			if (entry.sessionId !== sessionId) continue;
			const { brief } = entry;
			if (next?.role === 'coding' && brief.role === 'coding' && devOwner(next.step) === devOwner(brief.step))
				continue;
			if (next && isReview(next.role) && isReview(brief.role)) continue;
			throw Error('Use a fresh worker session; cannot share a session across roles');
		}
		if (next?.role === 'coding')
			return assignments.find(
				(entry) => entry.brief.role === 'coding' && devOwner(entry.brief.step) === devOwner(next.step)
			);
	}
	async replaceReviewer(key: string, sessionId: string, reason: string, stopped: boolean) {
		if (!stopped || !sessionId.trim() || !reason.trim())
			throw new Error('Stop the old reviewer and provide a replacement session and reason');
		const { progress } = await this.context(key);
		if (sessionId === progress.portable!.leadSessionId) throw new Error('Reviewer cannot use the lead session');
		const activePath = path.join(this.taskDir(key), 'active-dispatch.json');
		if (await this.active(key))
			throw new Error('Finish or cancel the active attempt before replacing the reviewer');
		// Claim the same exclusive slot as dispatch. Replacement is a local state transition, not a worker attempt.
		const lock = await fs.open(activePath, 'wx');
		try {
			await this.ensureSessionAvailable(key, progress, sessionId);
			const before = await this.reviewer(key, progress);
			if (!before) throw new Error('Dispatch the first reviewer before recording a replacement');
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
		} finally {
			await fs.close(lock);
			await fs.remove(activePath);
		}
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
		if (
			envelope.brief.role === 'verify' &&
			JSON.stringify(envelope.brief.commands) !== JSON.stringify(await this.commands(key))
		)
			throw new Error('Verification commands changed; build a fresh brief');
		return { active, envelope };
	}
	async recordChecks(key: string, role: 'coding' | 'verify', results: CommandResult[], step?: number) {
		const { active } = await this.requireActive(key, role, step);
		const { current } = await this.context(key);
		const dir = this.attemptDir(key, active.attemptId);
		const file = `checks-${randomUUID()}.json`;
		await writeOnce(path.join(dir, file), { results, snapshot: current });
		await fs.writeJson(path.join(dir, 'latest-check.json'), { file });
	}
	async acceptFile(key: string, bytes: Buffer) {
		let raw: unknown;
		try {
			raw = JSON.parse(bytes.toString('utf8'));
		} catch {
			throw new AppError('INVALID_RESULT', 'Expected a worker JSON object.');
		}
		if (!raw || typeof raw !== 'object' || !('summary' in raw)) return this.accept(key, raw);
		const { summary, ...payload } = raw;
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
			let checks: CommandResult[] = [];
			const latest = path.join(dir, 'latest-check.json');
			if (await fs.pathExists(latest)) {
				const { file } = await fs.readJson(latest);
				if (!/^checks-[a-f0-9-]{36}\.json$/.test(file))
					throw new AppError('CHECKS_OUTDATED', 'Invalid check record');
				checks = (await fs.readJson(path.join(dir, file))).results.map(({ command, code }: CommandResult) => ({
					command,
					code,
				}));
			} else if ('verdict' in payload && payload.verdict === 'pass')
				throw new AppError('CHECKS_OUTDATED', 'Run the assigned CLI checks before returning pass.');
			if (brief.role === 'coding')
				Object.assign(metadata, {
					step: brief.step.id,
					handoffPath: path.join(this.taskDir(key), 'logs', 'handoff.md'),
					checks,
					changedFiles: await this.deps.gitService.getDiffFiles(),
				});
			else metadata.commands = checks;
		}
		if (Object.keys(metadata).some((k) => Object.hasOwn(payload, k)))
			throw new AppError(
				'INVALID_RESULT',
				'Omit CLI-owned identity, paths, checks and Git fields from a compact result.'
			);
		return this.accept(key, { openQuestions: [], ...payload, ...metadata }, { bytes, summary });
	}
	async accept(key: string, raw: unknown, compact?: { bytes: Buffer; summary: string }) {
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
		const dir = this.attemptDir(key, result.attemptId);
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
		if (result.role === 'plan-review' || result.role === 'branch-review') {
			if (brief.reviewContext.contextVersion !== (await this.contextVersion(key, plan)))
				throw new Error('Review evidence changed during the attempt');
			const previous = await this.latestReview(key, progress, result.role, result.attemptId);
			const previousFindings = previous?.result.role === result.role ? previous.result.findings : [];
			const ids = result.findings.map((finding) => finding.id);
			const resolved = result.resolvedFindingIds ?? [];
			const prior = new Set(previousFindings.map((finding) => finding.id));
			if (
				ids.some((id) => !id) ||
				new Set(ids).size !== ids.length ||
				new Set(resolved).size !== resolved.length ||
				resolved.some((id) => !prior.has(id) || ids.includes(id)) ||
				[...prior].some((id) => id && !ids.includes(id) && !resolved.includes(id))
			)
				throw new Error(
					'Review must identify each finding and explicitly carry forward or resolve prior open findings'
				);
		}
		const trace = this.validateTrace(brief, result);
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
		if (result.verdict === 'pass' && (result.role === 'coding' || result.role === 'verify')) {
			const latest = (await fs.readJson(path.join(dir, 'latest-check.json'))) as { file: string };
			const checked = (await fs.readJson(path.join(dir, latest.file))) as {
				results: CommandResult[];
				snapshot: Snapshot;
			};
			const reported = result.role === 'coding' ? result.checks : result.commands;
			// Workers report command and exit code only; the CLI retains the full output in checks-*.json.
			const outcome = (items: Array<{ command: string; code: number }>) =>
				JSON.stringify(items.map(({ command, code }) => ({ command, code })));
			if (!sameSnapshot(current, checked.snapshot) || outcome(checked.results) !== outcome(reported))
				throw new AppError('CHECKS_OUTDATED', 'Result must match current CLI-executed checks');
			if (result.role === 'verify') {
				await this.requirePass(key, 'branch-review');
				const expected = await this.commands(key);
				if (JSON.stringify(expected) !== JSON.stringify(reported.map((item) => item.command)))
					throw new Error('Required verification commands changed');
			}
			if (result.role === 'coding') {
				const changed = (await this.deps.gitService.getDiffFiles()).sort();
				if (JSON.stringify(changed) !== JSON.stringify([...result.changedFiles].sort()))
					throw new Error('Changed files do not match Git');
				if (!(await fs.pathExists(result.handoffPath))) throw new Error('Handoff artifact is missing');
			}
		}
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
		if (trace) {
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
		await fs.remove(path.join(this.taskDir(key), 'active-dispatch.json'));
		return { accepted: true, verdict: result.verdict, receiptPath };
	}
	async requirePass(key: string, role: 'coding' | 'branch-review' | 'verify', step?: number) {
		return this.checkedReceipt(key, role, step, true);
	}

	/** Share a single read snapshot, while allowing either role to have stale evidence. */
	async currentOutcomes(key: string) {
		const context = await this.context(key);
		const receipts = await this.receipts(key);
		const inspect = (role: 'branch-review' | 'verify') =>
			this.checkedReceipt(key, role, undefined, false, context, receipts).catch(() => undefined);
		return { 'branch-review': await inspect('branch-review'), 'verify': await inspect('verify') };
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
		const receipts = history ?? (await this.receipts(key));
		if (role !== 'coding') await this.requirePlanPass(key, progress, plan, current, { receipts });
		const latest = receipts.find(
			({ result }) =>
				result.runId === progress.portable!.runId &&
				result.role === role &&
				(result.role !== 'coding' || result.step === step)
		);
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
		return result;
	}
	async runResults(key: string, runId: string) {
		return (await this.receipts(key)).map((r) => r.result).filter((r) => r.runId === runId && r.jiraKey === key);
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
	/** Review only what changed since the last passing review, as long as that head is still in the branch history. */
	private async reviewBase(key: string, progress: ProgressState, current: Snapshot) {
		const lastPass = (await this.receipts(key)).find(
			(receipt) =>
				receipt.result.runId === progress.portable!.runId &&
				receipt.result.role === 'branch-review' &&
				receipt.result.verdict === 'pass'
		);
		if (
			!lastPass ||
			lastPass.result.role !== 'branch-review' ||
			lastPass.snapshot.contextHash !== current.contextHash
		)
			return progress.portable!.baseSha;
		const { plan } = await this.context(key);
		const contextVersion = await this.contextVersion(key, plan);
		if ((await this.envelope(key, lastPass.result.attemptId)).brief.reviewContext.contextVersion !== contextVersion)
			return progress.portable!.baseSha;
		const reviewedHead = lastPass.result.headSha;
		try {
			await simpleGit(this.deps.rootDir).raw(['merge-base', '--is-ancestor', reviewedHead, 'HEAD']);
			return reviewedHead;
		} catch {
			return progress.portable!.baseSha;
		}
	}
	async cancel(key: string, stopped: boolean, reason?: string) {
		if (!stopped) throw new Error('Stop the native worker first, then pass --stopped');
		const active = await this.active(key);
		if (!active) throw new Error('No active dispatch');
		await writeOnce(path.join(this.attemptDir(key, active.attemptId), 'cancelled.json'), {
			...active,
			snapshot: await this.context(key)
				.then((c) => c.current)
				.catch(() => undefined),
			stoppedAt: new Date().toISOString(),
			reason,
		});
		await fs.remove(path.join(this.taskDir(key), 'active-dispatch.json'));
		return { cancelled: active.attemptId };
	}
	async nextAction(key: string): Promise<Pick<ResumeResult, 'nextAction' | 'actionKind' | 'devSession'>> {
		const saved = await this.deps.taskStore.loadProgress(key);
		if (saved?.portable) {
			const intent = await readCommitIntent(this.commitIntentPath(key, saved));
			if (intent) return { actionKind: 'commit', nextAction: `vibe commit ${key} --step ${intent.step}` };
		}
		const active = await this.active(key);
		if (active) {
			return {
				actionKind: 'wait',
				nextAction: `Wait for ${active.sessionId}, then vibe ${(await this.envelope(key, active.attemptId)).brief.role === 'coding' ? 'finish' : 'result'} ${key} --from <result.json>; if unavailable, stop it and run vibe dispatch-cancel ${key} --stopped`,
			};
		}
		const context = await this.context(key);
		const { progress, plan, current } = context;
		let history: Receipt[] | undefined;
		const receipts = async () => (history ??= await this.receipts(key));
		const failure = async (role: RoleBrief['role'], stepId?: number) => {
			const last = (await receipts()).find(
				({ result }) =>
					result.runId === progress.portable!.runId &&
					result.role === role &&
					(result.role !== 'coding' || result.step === stepId)
			);
			if (!last || !sameSnapshot(current, last.snapshot) || last.result.verdict === 'pass') return;
			const { result } = last;
			const { brief } = await this.envelope(key, result.attemptId);
			if (brief.reviewContext.contextVersion !== (await this.contextVersion(key, plan))) return;
			const evidence = path.join(this.attemptDir(key, result.attemptId), 'receipt.json');
			if (result.openQuestions.length)
				return {
					actionKind: 'ask' as const,
					nextAction:
						'Ask the user in Simplified Chinese, then resolve the blocker in ' +
						evidence +
						' — ' +
						result.openQuestions.join(' / '),
				};
			if (result.verdict === 'blocked')
				return {
					actionKind: 'retry' as const,
					nextAction:
						'Inspect ' +
						evidence +
						'. Resolve the blocker before retrying ' +
						role +
						'. Ask for missing input if needed.',
				};
			if (role === 'plan-review')
				return {
					actionKind: 'revise' as const,
					nextAction:
						'Resolve the findings in ' +
						evidence +
						' and resubmit vibe plan ' +
						key +
						' --from <plan.json>',
				};
			if (role === 'coding')
				return {
					actionKind: 'recover' as const,
					nextAction: 'Inspect ' + evidence + ' and correct the failed step before retrying.',
				};
			return {
				actionKind: 'fix' as const,
				nextAction:
					'Inspect ' +
					evidence +
					' and queue vibe fix ' +
					key +
					' for defects. Retry only after resolving the failure.',
			};
		};
		if (current.clean) {
			try {
				await this.requirePlanPass(key, progress, plan, current, { receipts: await receipts() });
			} catch (error) {
				if (!(error instanceof AppError) || error.code !== 'PLAN_NOT_APPROVED') throw error;
				return (await failure('plan-review')) ?? dispatchAction(key, 'plan-review');
			}
		}
		const open = plan.steps.filter((step) => step.status !== 'committed');
		const step = open.find((item) => item.id === progress.currentStep) ?? open[0];
		if (!current.clean && step && step.status !== 'pending' && step.status !== 'failed') {
			try {
				await this.checkedReceipt(key, 'coding', step.id, true, context, await receipts());
				return { actionKind: 'commit', nextAction: `vibe commit ${key} --step ${step.id}` };
			} catch (error) {
				if (!(error instanceof AppError) || error.code !== 'STEP_NOT_CHECKED') throw error;
			}
		}
		if (!current.clean) {
			const prior = await this.takeover(key, context);
			if (prior)
				return {
					actionKind: prior.questions?.length ? 'ask' : 'recover',
					nextAction:
						(prior.questions?.length
							? 'Ask in Simplified Chinese: ' + prior.questions.join(' / ') + '. '
							: '') +
						'Preserve unfinished changes. Inspect the diff and prior evidence in ' +
						prior.dir +
						'. If edits belong to this step, run ' +
						dispatchAction(key, 'coding', prior.step.id).nextAction +
						' --takeover ' +
						prior.id +
						'. Ask before using ambiguous edits.',
				};
			return {
				actionKind: 'recover',
				nextAction: `Preserve unfinished changes, inspect ownership and resolve unrelated changes before retrying vibe resume ${key}`,
			};
		}
		if (step) {
			if (!canStartCoding(progress, plan, step.id))
				return { actionKind: 'review', nextAction: `Inspect the current plan and run vibe review ${key}` };
			const failed = await failure('coding', step.id);
			if (failed) return failed;
			const owner = devOwner(step);
			const research = owner === 'infra' ? progress.portable?.infraSession : undefined;
			const last = (await this.assignments(key, progress)).find(
				(a) => a.brief.role === 'coding' && devOwner(a.brief.step) === owner
			);
			return {
				...dispatchAction(key, 'coding', step.id),
				devSession: last
					? { owner, action: last.cancelled ? 'REPLACE' : 'RESUME', sessionId: last.sessionId }
					: research
						? { owner, action: 'RESUME', sessionId: research }
						: { owner, action: 'CREATE' },
			};
		}
		try {
			await this.checkedReceipt(key, 'branch-review', undefined, true, context, await receipts());
		} catch (error) {
			if (!(error instanceof AppError) || error.code !== 'CODE_REVIEW_NOT_PASSED') throw error;
			return (await failure('branch-review')) ?? dispatchAction(key, 'branch-review');
		}
		try {
			await this.checkedReceipt(key, 'verify', undefined, true, context, await receipts());
		} catch (error) {
			if (!(error instanceof AppError) || error.code !== 'TASK_NOT_VERIFIED') throw error;
			return (await failure('verify')) ?? dispatchAction(key, 'verify');
		}
		return progress.status === 'pr_ready'
			? { actionKind: 'pr', nextAction: `vibe pr ${key}` }
			: dispatchAction(key, 'verify');
	}
}
