import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { briefSchema, type RoleBrief } from '../contracts/brief-schema.js';
import { roleResultSchema, type RoleResult } from '../contracts/role-result-schema.js';
import { AppError } from '../shared/errors.js';
import type { BriefOptions, CommandResult, ProgressState, WorkflowOrchestratorDeps } from '../shared/types.js';
import { assertValidJiraKey } from '../shared/validation.js';
import { hash, retainFile, sameSnapshot, snapshot, writeOnce, type Snapshot } from './artifacts.js';
import { assembleBrief, renderPortableBrief } from './brief.js';
import { verificationCommands } from './verification.js';

interface Envelope {
	brief: RoleBrief;
	briefHash: string;
	snapshot: Snapshot;
}
interface Dispatch {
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
	private async active(key: string): Promise<Dispatch | null> {
		const file = path.join(this.taskDir(key), 'active-dispatch.json');
		return (await fs.pathExists(file)) ? (fs.readJson(file) as Promise<Dispatch>) : null;
	}
	async ensureIdle(key: string) {
		if (await this.active(key)) throw new Error('Wait for the active worker result before a lead mutation');
	}
	async commands(key: string) {
		const { progress } = await this.context(key);
		return verificationCommands(this.deps, key, progress);
	}
	async buildBrief(key: string, options: BriefOptions) {
		const { progress, plan, current } = await this.context(key);
		if (await this.active(key)) throw new Error('Finish or stop the active role before creating another brief');
		if (!current.clean) throw new Error('Start each portable attempt from a clean worktree');
		if (options.role === 'coding') {
			if (!['plan_approved', 'coding'].includes(progress.status))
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
			reviewBaseSha: options.role === 'branch-review' ? await this.reviewBase(key, progress) : undefined,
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
			briefHash,
			jsonPath: path.join(dir, 'brief.json'),
			reportPath: path.join(dir, 'brief.md'),
			resultReportPath: brief.reportPath,
			appliedRules: brief.rules.map((rule) => rule.sourceId),
		};
	}
	async dispatch(key: string, attemptId: string, sessionId: string) {
		if (!sessionId.trim()) throw new Error('A native session ID is required');
		const { progress, current } = await this.context(key);
		const envelope = await this.envelope(key, attemptId);
		if (!sameSnapshot(current, envelope.snapshot)) throw new Error('Brief is stale; build a fresh brief');
		if (envelope.brief.role === 'lead') throw new Error('Lead is the main session, not a dispatched worker');
		if (sessionId === progress.portable!.leadSessionId) throw new Error('Worker cannot use the lead session');
		const attempts = path.join(this.taskDir(key), 'attempts');
		for (const id of await fs.readdir(attempts)) {
			const file = path.join(attempts, id, 'dispatch.json');
			if (!(await fs.pathExists(file)) || ((await fs.readJson(file)) as Dispatch).sessionId !== sessionId)
				continue;
			// A coding worker may keep its context across retries of one step; any other reuse breaks role independence.
			const previous = await this.envelope(key, id);
			const sameCodingStep =
				envelope.brief.role === 'coding' &&
				previous.brief.role === 'coding' &&
				previous.brief.step.id === envelope.brief.step.id;
			if (!sameCodingStep)
				throw new Error('Use a fresh worker session; only coding retries of the same step may reuse one');
		}
		const dispatch: Dispatch = {
			attemptId,
			sessionId,
			leadSessionId: progress.portable!.leadSessionId,
			dispatchedAt: new Date().toISOString(),
		};
		// Exclusive creation serializes dispatches across separate CLI processes.
		await writeOnce(path.join(this.taskDir(key), 'active-dispatch.json'), dispatch);
		try {
			await writeOnce(path.join(this.attemptDir(key, attemptId), 'dispatch.json'), dispatch);
		} catch (error) {
			await fs.remove(path.join(this.taskDir(key), 'active-dispatch.json'));
			throw error;
		}
		return dispatch;
	}
	async requireActive(key: string, role: 'coding' | 'verify', step?: number) {
		const active = await this.active(key);
		if (!active) throw new Error(`Dispatch ${role} before running this command`);
		const envelope = await this.envelope(key, active.attemptId);
		if (envelope.brief.role !== role || (role === 'coding' && envelope.brief.step?.id !== step))
			throw new Error('Command does not match the active role');
		const { current } = await this.context(key);
		if (current.headSha !== envelope.snapshot.headSha || current.planHash !== envelope.snapshot.planHash)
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
	async accept(key: string, raw: unknown) {
		const result = roleResultSchema.parse(raw);
		const active = await this.active(key);
		if (!active || active.attemptId !== result.attemptId || active.sessionId !== result.sessionId)
			throw new Error('Result does not match the active dispatch');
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
			throw new Error('Result identity does not match its brief');
		if (current.headSha !== brief.repository.headSha || current.planHash !== envelope.snapshot.planHash)
			throw new Error('Repository or plan changed during the attempt');
		const dir = this.attemptDir(key, result.attemptId);
		if (!(await fs.pathExists(result.reportPath))) throw new Error('Role report is missing');
		if (result.role !== 'coding' && (!current.clean || !sameSnapshot(current, envelope.snapshot)))
			throw new Error('Read-only role modified the worktree');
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
				throw new Error('Result must match current CLI-executed checks');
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
		await fs.remove(path.join(this.taskDir(key), 'active-dispatch.json'));
		return { accepted: true, verdict: result.verdict, receiptPath: path.join(dir, 'receipt.json') };
	}
	async requirePass(key: string, role: 'coding' | 'branch-review' | 'verify', step?: number) {
		const { current } = await this.context(key);
		const receipts: Receipt[] = [];
		const attempts = path.join(this.taskDir(key), 'attempts');
		for (const id of (await fs.pathExists(attempts)) ? await fs.readdir(attempts) : []) {
			const file = path.join(attempts, id, 'receipt.json');
			if (!(await fs.pathExists(file))) continue;
			const receipt = (await fs.readJson(file)) as Receipt;
			if (
				receipt.result.role === role &&
				(role !== 'coding' || (receipt.result.role === 'coding' && receipt.result.step === step))
			)
				receipts.push(receipt);
		}
		const latest = receipts.sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt))[0];
		if (!latest || latest.result.verdict !== 'pass' || !sameSnapshot(current, latest.snapshot))
			throw new AppError(
				role === 'branch-review'
					? 'CODE_REVIEW_NOT_PASSED'
					: role === 'coding'
						? 'STEP_NOT_CHECKED'
						: 'TASK_NOT_VERIFIED',
				`A current passing ${role} result is required. Build a brief, dispatch the role and accept its result.`
			);
		roleResultSchema.parse(latest.result);
		await this.envelope(key, latest.result.attemptId);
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
	private async reviewBase(key: string, progress: ProgressState) {
		const lastPass = (await this.receipts(key)).find(
			(receipt) => receipt.result.role === 'branch-review' && receipt.result.verdict === 'pass'
		);
		if (!lastPass || lastPass.result.role !== 'branch-review') return progress.portable!.baseSha;
		const reviewedHead = lastPass.result.headSha;
		try {
			await simpleGit(this.deps.rootDir).raw(['merge-base', '--is-ancestor', reviewedHead, 'HEAD']);
			return reviewedHead;
		} catch {
			return progress.portable!.baseSha;
		}
	}
	async cancel(key: string, stopped: boolean) {
		if (!stopped) throw new Error('Stop the native worker first, then pass --stopped');
		const active = await this.active(key);
		if (!active) throw new Error('No active dispatch');
		await writeOnce(path.join(this.attemptDir(key, active.attemptId), 'cancelled.json'), {
			...active,
			stoppedAt: new Date().toISOString(),
		});
		await fs.remove(path.join(this.taskDir(key), 'active-dispatch.json'));
		return { cancelled: active.attemptId };
	}
	async nextAction(key: string) {
		const active = await this.active(key);
		if (active)
			return `Wait for ${active.sessionId}, then vibe result ${key} --from <result.json>; if unavailable, stop it and run vibe dispatch-cancel ${key} --stopped`;
		const { progress, plan } = await this.context(key);
		const step = plan.steps.find((item) => item.status !== 'committed');
		if (step) {
			try {
				await this.requirePass(key, 'coding', step.id);
				return `vibe commit ${key} --step ${step.id}`;
			} catch {
				return `vibe brief ${key} --role coding --step ${step.id}`;
			}
		}
		try {
			await this.requirePass(key, 'branch-review');
		} catch {
			return `vibe brief ${key} --role branch-review`;
		}
		try {
			await this.requirePass(key, 'verify');
		} catch {
			return `vibe brief ${key} --role verify`;
		}
		return progress.status === 'pr_ready' ? `vibe pr ${key}` : `vibe brief ${key} --role verify`;
	}
}
