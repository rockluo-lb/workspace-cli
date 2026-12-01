import fs from 'fs-extra';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import type { ExecutionPlan, ProgressState } from '../shared/types.js';

export function hash(content: string | Buffer): string {
	return createHash('sha256').update(content).digest('hex');
}

export async function writeOnce(file: string, value: unknown): Promise<void> {
	await fs.ensureDir(path.dirname(file));
	await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
}

export async function snapshot(root: string, progress: ProgressState, plan: ExecutionPlan) {
	const git = simpleGit(root);
	const branch = (await git.branchLocal()).current;
	if (branch !== progress.branch) throw new Error(`Expected branch ${progress.branch}, got ${branch}`);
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
		planHash: hash(
			JSON.stringify(plan.steps.map(({ status: _status, ...step }) => step)) +
				JSON.stringify(plan.decisions ?? [])
		),
	};
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>;

export function sameSnapshot(a: Snapshot, b: Snapshot) {
	return a.headSha === b.headSha && a.worktreeHash === b.worktreeHash && a.planHash === b.planHash;
}

export async function retainFile(source: string, target: string) {
	const data = await fs.readFile(source);
	if (await fs.pathExists(target)) {
		if (hash(await fs.readFile(target)) !== hash(data)) throw new Error('Previously retained artifact differs');
		return;
	}
	await fs.writeFile(target, data, { flag: 'wx' });
}
