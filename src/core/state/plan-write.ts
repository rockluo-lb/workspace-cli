import fs from 'fs-extra';
import path from 'node:path';
import { hash } from '../portable/artifacts.js';
import { writeJsonAtomic } from '../shared/fs-utils.js';
import type { ExecutionPlan, ProgressState, TaskStore } from '../shared/types.js';

const pending = '.plan-write.json';

export function storedPlan(plan: ExecutionPlan) {
	const steps = plan.steps.map(({ status, ...step }) =>
		status === 'committed' || status === 'pending' ? step : { ...step, status }
	);
	return { ...plan, steps };
}

export function storedProgress(progress: ProgressState) {
	const { requirementsHash: _derived, ...state } = progress;
	return state;
}

interface PlanWrite {
	previous: ReturnType<typeof storedPlan> | null;
	previousHash: string;
	planHash: string;
	before: string;
	after: string;
}

function version(value: unknown) {
	return hash(JSON.stringify(value));
}

// A reader must not expose the new plan alongside the old approvals after an interrupted write.
export async function readPublishedPlan(dir: string, plan: ReturnType<typeof storedPlan> | null, progress: unknown) {
	const file = path.join(dir, pending);
	const record: PlanWrite | undefined = await fs.readJson(file).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (record === undefined) return;
	if (!record || record.previousHash !== version(record.previous))
		throw Error('Invalid plan rollback record. Preserve the task for inspection.');
	const current = version(progress);
	const planHash = version(plan);
	if (current === record.after && planHash === record.planHash) return { plan };
	if (current !== record.before || (planHash !== record.planHash && planHash !== record.previousHash))
		throw Error('Task changed during plan publication. Preserve the task and inspect the interrupted write.');
	return { plan: record.previous };
}

// Called under the task write lock. Never undo a completed progress write or replace unrelated edits.
export async function recoverPlanWrite(dir: string) {
	const file = path.join(dir, pending);
	if (!(await fs.pathExists(file))) return;
	const target = path.join(dir, 'plan.json');
	const current = (await fs.pathExists(target)) ? await fs.readJson(target) : null;
	const published = await readPublishedPlan(dir, current, await fs.readJson(path.join(dir, 'progress.json')));
	if (!published) return;
	if (version(published.plan) !== version(current)) {
		if (published.plan === null) await fs.rm(target, { force: true });
		else await writeJsonAtomic(target, published.plan);
	}
	await fs.unlink(file);
}

export async function saveGeneratedPlan(store: TaskStore, key: string, plan: ExecutionPlan, progress: ProgressState) {
	const dir = store.taskDir(key);
	const target = path.join(dir, 'plan.json');
	const file = path.join(dir, pending);
	const previous = (await fs.pathExists(target)) ? await fs.readJson(target) : null;
	const record: PlanWrite = {
		previous,
		previousHash: version(previous),
		planHash: version(storedPlan(plan)),
		before: version(await fs.readJson(path.join(dir, 'progress.json'))),
		after: version(storedProgress(progress)),
	};
	// Equivalent progress can be written first without exposing a partially updated task.
	if (record.before === record.after) {
		await store.saveProgress(key, progress);
		await store.savePlan(key, plan);
		return;
	}
	await writeJsonAtomic(file, record);
	try {
		await store.savePlan(key, plan);
		await store.saveProgress(key, progress);
	} catch (error) {
		await recoverPlanWrite(dir);
		throw error;
	}
	// The new plan and progress are durable. A later writer can clear the completed record.
	await fs.unlink(file).catch(() => console.warn('计划已保存，临时记录将在下次写入时清理。'));
}
