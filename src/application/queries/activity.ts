import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { keySchema, type TaskAttempt } from '../../contracts/task-activity.js';
import { pendingDecision } from '../../core/approval/decision.js';
import type { createQueryApp } from '../../core/create-app.js';
import { hash } from '../../core/portable/artifacts.js';
import { AppError } from '../../core/shared/errors.js';
import { taskStatuses } from '../../core/shared/types.js';
import { attemptsFor } from './attempts.js';
import { directory, inventory } from './files.js';

export type QueryApp = Awaited<ReturnType<typeof createQueryApp>>;
export function activityReader(root: string, { taskStore, orchestrator, stateRoot }: QueryApp) {
	const base = path.dirname(path.dirname(stateRoot));
	const tasksDir = path.join(stateRoot, 'tasks');
	const portable = orchestrator.portable;
	async function canonicalTasks() {
		const canonical = path.join(await realpath(base), path.relative(base, tasksDir));
		await directory(canonical);
		return canonical;
	}
	async function readTask(key: string) {
		keySchema.parse(key);
		const dir = path.join(await canonicalTasks(), key);
		const { files, revision: inventoryRevision } = await inventory(dir);
		const { progress: p, plan, issue } = await taskStore.loadTask(key);
		if (
			p.jiraKey !== key ||
			p.targetRoot !== root ||
			!taskStatuses.includes(p.status) ||
			issue?.key !== key ||
			(plan && plan.jiraKey !== key)
		)
			throw Error('Inconsistent identity');
		const revision = hash(JSON.stringify([inventoryRevision, p, plan, issue]));
		const runId = p.portable?.runId ?? p.runId ?? null;
		if ((p.portable || runId !== null) && (typeof runId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(runId)))
			throw Error('Invalid run');

		return { dir, files, inventoryRevision, p, plan, issue, revision, runId };
	}
	async function currentReceipts(
		key: string,
		eligible: boolean,
		attempts: TaskAttempt[],
		warnings: string[],
		recorded?: () => ReturnType<typeof portable.recordedDelivery>
	) {
		const flags: { recordedOnly?: boolean; needsReview?: boolean } = {};
		async function readOutcomes() {
			if (!eligible || !attempts.some((a) => a.acceptedAt && (a.role === 'branch-review' || a.role === 'verify')))
				return;
			try {
				const live = await portable.currentOutcomes(key);
				if (live['branch-review'] || live.verify || !recorded) return live;
			} catch (error) {
				if (!(error instanceof AppError) || error.code !== 'BASE_BRANCH_CHANGED') return;
			}
			const saved = await recorded?.().catch(() => undefined);
			if (!saved) return;
			flags.recordedOnly = true;
			flags.needsReview = saved.needsReview;
			if (saved.needsReview)
				warnings.push(
					'展示上次通过验收的版本 ' + saved.verify.headSha.slice(0, 8) + '。后续提交需重新进行分支评审。'
				);
			return saved;
		}
		const outcomes = await readOutcomes();
		const current = (kind: 'verify' | 'branch-review') => {
			const latest = attempts.find((a) => a.role === kind && a.acceptedAt);
			if (!latest) return;
			const result = outcomes?.[kind];
			for (const item of attempts)
				if (item.role === kind && item.acceptedAt) item.current = item.id === result?.attemptId;
			if (!result || result.role !== kind || !attempts.some((a) => a.current && a.role === kind)) {
				warnings.push(
					(kind === 'verify' ? '最终验证' : '分支评审') + '回执已过期或无法核实当前分支和快照，仅作历史记录。'
				);
				return;
			}
			return result;
		};
		const review = current('branch-review');
		const verification = current('verify');

		return { review, verification, ...flags };
	}
	async function readActivity(key: string, mode: 'read' | 'write' = 'write') {
		const taskData = await readTask(key);
		const { dir, files, p, plan, runId } = taskData;

		const activity = await attemptsFor(dir, files, key, p.portable?.runId ?? null);
		const pending = pendingDecision(p, plan);
		const steps = plan?.steps ?? [];
		const committed = steps.filter((s) => s.status === 'committed').length;
		const warnings: string[] = [];
		if (!runId) warnings.push('历史任务没有运行 ID，仅显示已记录的信息。');

		const { attempts, role } = activity;
		const complete = committed === steps.length;
		const receipts = await currentReceipts(
			key,
			!!p.portable && complete,
			attempts,
			warnings,
			mode === 'read' && plan && p.status === 'pr_ready' && !pending
				? () => portable.recordedDelivery(key, p, plan)
				: undefined
		);

		const trace = !!(p.portable || plan?.spec?.verificationMethods);
		const dispatched = !!role || files.has('active-dispatch.json');
		const feedback = (p.acceptanceFeedback ?? []).filter((item) => item.runId === runId);

		return {
			...taskData,
			...activity,
			key,
			pending,
			steps,
			committed,
			complete,
			warnings,
			receipts,
			trace,
			dispatched,
			feedback,
		};
	}
	async function run(key: string) {
		try {
			const dir = path.join(await canonicalTasks(), keySchema.parse(key));
			await directory(dir);
			const file = path.join(dir, 'progress.json');
			if ((await realpath(file)) !== file) return null;
			const progress = JSON.parse(await readFile(file, 'utf8'));
			const value = progress.portable?.runId ?? progress.runId;
			return typeof value === 'string' && /^[\w-]+$/.test(value) ? value : null;
		} catch {
			return null;
		}
	}

	return { readActivity, canonicalTasks, tasksDir, run };
}
export type Activity = Awaited<ReturnType<ReturnType<typeof activityReader>['readActivity']>>;

export async function currentActivity(root: string, app: QueryApp, key: string, mode: 'read' | 'write' = 'write') {
	const task = await activityReader(root, app).readActivity(key, mode);
	if ((await inventory(task.dir)).revision !== task.inventoryRevision) throw Error('Task changed during read');
	return task;
}

export function decisionActions({ p, pending, committed, dispatched }: Activity, enabled: boolean) {
	if (!enabled || !pending?.digest || dispatched) return [];
	const canRevise = !committed && ['planned', 'reviewing', 'plan_approved', 'failed', 'coding'].includes(p.status);
	return canRevise ? ['approve', 'request-changes'] : ['approve'];
}
