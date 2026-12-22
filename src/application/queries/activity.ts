import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { keySchema, type Summary, type Task } from '../../contracts/dashboard.js';
import { pendingDecision } from '../../core/approval/decision.js';
import type { createQueryApp } from '../../core/create-app.js';
import { hash } from '../../core/portable/artifacts.js';
import type { ProgressState, TaskStatus } from '../../core/shared/types.js';
import { attemptsFor } from './attempts.js';
import { directory, inventory } from './files.js';

export const phases: Record<TaskStatus, Summary['displayStatus']> = {
	initialized: 'Planning',
	context_ready: 'Planning',
	planned: 'Reviewing',
	reviewing: 'Reviewing',
	plan_approved: 'Developing',
	coding: 'Developing',
	code_review: 'Reviewing',
	verifying: 'Verifying',
	pr_ready: 'Ready',
	failed: 'Blocked',
	aborted: 'Aborted',
};

function taskTimeline(p: ProgressState) {
	const timeline: Task['timeline'] = (p.statusHistory ?? []).map((h) => ({
		at: h.at,
		label: h.status === 'failed' ? '检查失败 · failed' : h.status,
	}));
	for (const { at, value } of p.human?.approvals ?? []) timeline.push({ at, label: '人工确认 · ' + value.stage });
	for (const change of p.human?.changes ?? []) {
		timeline.push({ at: change.at, label: '要求调整 · ' + change.stage });
		if (change.revisedAt) timeline.push({ at: change.revisedAt, label: '已修订方案 · ' + change.stage });
	}
	return timeline;
}

function taskFeedback(p: ProgressState, runId: string | null, timeline: Task['timeline']) {
	const feedback = (p.acceptanceFeedback ?? []).filter((f) => f.runId === runId);
	for (const item of feedback) {
		timeline.push({ at: item.at, label: '验收反馈 · ' + item.acceptanceId });
		if (item.fix)
			timeline.push({
				at: item.fix.at,
				label: '追加 Fix · ' + item.acceptanceId + ' · ' + (item.fix.fixId ?? 'Step ' + item.fix.stepId),
			});
	}

	return feedback;
}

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
		const p = await taskStore.loadProgress(key);
		const plan = await taskStore.loadPlan(key);
		const issue = await taskStore.loadIssue(key);
		if (
			!p ||
			p.jiraKey !== key ||
			p.targetRoot !== root ||
			!Object.hasOwn(phases, p.status) ||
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
	async function currentReceipts(key: string, eligible: boolean, attempts: Task['attempts'], warnings: string[]) {
		// Open steps invalidate delivery receipts even before a worker changes Git.
		const outcomes =
			eligible && attempts.some((a) => a.acceptedAt && (a.role === 'branch-review' || a.role === 'verify'))
				? await portable.currentOutcomes(key).catch(() => undefined)
				: undefined;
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

		return { review, verification };
	}
	async function readActivity(key: string) {
		const taskData = await readTask(key);
		const { dir, files, p, plan, runId } = taskData;
		const timeline = taskTimeline(p);
		const activity = await attemptsFor(dir, files, key, p.portable?.runId ?? null, timeline);
		const pending = pendingDecision(p, plan);
		const steps = plan?.steps ?? [];
		const committed = steps.filter((s) => s.status === 'committed').length;
		const warnings: string[] = [];
		if (!runId) warnings.push('历史任务没有运行 ID，仅显示已记录的信息。');

		const { attempts, role } = activity;
		const complete = committed === steps.length;
		const receipts = await currentReceipts(key, !!p.portable && complete, attempts, warnings);

		const trace = !!(p.portable || plan?.spec?.verificationMethods);
		const dispatched = !!role || files.has('active-dispatch.json');
		const feedback = taskFeedback(p, runId, timeline);

		return {
			...taskData,
			...activity,
			key,
			timeline,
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

export async function currentActivity(root: string, app: QueryApp, key: string) {
	const task = await activityReader(root, app).readActivity(key);
	if ((await inventory(task.dir)).revision !== task.inventoryRevision) throw Error('Task changed during read');
	return task;
}

export function decisionActions({ p, pending, committed, dispatched }: Activity, enabled: boolean) {
	if (!enabled || !pending?.digest || dispatched) return [];
	const canRevise = !committed && ['planned', 'reviewing', 'plan_approved', 'failed', 'coding'].includes(p.status);
	return canRevise ? ['approve', 'request-changes'] : ['approve'];
}
