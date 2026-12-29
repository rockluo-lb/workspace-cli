import fs from 'fs-extra';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { AppError } from '../shared/errors.js';
import type { ExecutionPlan, ProgressState } from '../shared/types.js';

export function hash(content: string | Buffer): string {
	return createHash('sha256').update(content).digest('hex');
}

export async function writeOnce(file: string, value: unknown, spaces = 2): Promise<void> {
	await retainBytes(Buffer.from(JSON.stringify(value, null, spaces) + '\n'), file, 'reject');
}

export async function retainPlan(dir: string, runId: string, plan: ExecutionPlan) {
	if (!/^[a-zA-Z0-9_-]+$/.test(runId)) throw Error('Invalid run');
	const planRef = hash(JSON.stringify(plan));
	const file = path.join(dir, 'history', runId, 'plans', planRef, 'plan.json');
	await retainBytes(Buffer.from(JSON.stringify(plan, null, 2) + '\n'), file);
	return { file, planRef };
}

export function planVersion(plan: ExecutionPlan) {
	// Status changes are execution bookkeeping, not changes to approved instructions.
	return hash(JSON.stringify({ ...plan, steps: plan.steps.map(({ status: _status, ...step }) => step) }));
}

export async function snapshot(root: string, progress: ProgressState, plan: ExecutionPlan, contextHash?: string) {
	const git = simpleGit(root);
	const branch = (await git.branchLocal()).current;
	if (branch !== progress.branch)
		throw new AppError('BASE_BRANCH_CHANGED', `Expected branch ${progress.branch}, got ${branch}`);
	const headSha = await git.revparse(['HEAD']);
	const status = await git.status();
	const changes = await git.raw(['diff', 'HEAD', '--binary']);
	const untracked = await Promise.all(
		status.not_added.sort().map(async (file) => [file, hash(await fs.readFile(path.join(root, file)))])
	);
	return {
		headSha,
		clean: status.isClean(),
		worktreeHash: hash(JSON.stringify([changes, untracked, status.files])),
		planHash: planVersion(plan),
		...(contextHash && { contextHash }),
	};
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>;

export function sameInputs(a: Snapshot, b: Snapshot) {
	return a.headSha === b.headSha && a.planHash === b.planHash && a.contextHash === b.contextHash;
}

export function sameSnapshot(a: Snapshot, b: Snapshot) {
	return sameInputs(a, b) && a.worktreeHash === b.worktreeHash;
}

export async function retainFile(source: string, target: string) {
	await retainBytes(await fs.readFile(source), target);
}

export async function retainBytes(data: Buffer, target: string, existing: 'match' | 'reject' = 'match') {
	await fs.ensureDir(path.dirname(target));
	if (existing === 'match' && (await fs.pathExists(target))) {
		if (!(await fs.readFile(target)).equals(data)) throw new Error('Previously retained artifact differs');
		return;
	}
	const temporary = `${target}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(temporary, data, { flag: 'wx' });
		await fs.link(temporary, target);
	} catch (error) {
		if (existing === 'reject' || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
		if (!(await fs.readFile(target)).equals(data))
			throw new Error('Previously retained artifact differs', { cause: error });
	} finally {
		await fs.remove(temporary);
	}
}

export async function sharedSource(history: string, reference: string, content: string) {
	const contentHash = hash(content);
	const snapshotPath = path.join(history, 'sources', `${contentHash}.txt`);
	await retainBytes(Buffer.from(content), snapshotPath);
	return { reference, snapshotPath, contentHash };
}
