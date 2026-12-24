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
	await fs.ensureDir(path.dirname(file));
	await fs.writeFile(file, `${JSON.stringify(value, null, spaces)}\n`, { flag: 'wx' });
}

export function planVersion(plan: ExecutionPlan) {
	// Status changes are execution bookkeeping, not changes to approved instructions.
	return hash(JSON.stringify({ ...plan, steps: plan.steps.map(({ status: _status, ...step }) => step) }));
}

export function hostedLead() {
	return process.env.VIBE_HOST_CONTROL ? process.env.CODEX_THREAD_ID : undefined;
}
export function taskHead(progress: ProgressState) {
	const fix = progress.fixes
		?.slice()
		.reverse()
		.find((f) => f.sha && f.afterSteps === progress.commits.length);
	return fix?.sha ?? progress.commits.at(-1)?.sha ?? progress.portable?.baseSha;
}

export async function snapshot(root: string, progress: ProgressState, plan: ExecutionPlan, contextHash?: string) {
	const git = simpleGit(root);
	const branch = (await git.branchLocal()).current;
	if (branch !== progress.branch)
		throw new AppError('BASE_BRANCH_CHANGED', `Expected branch ${progress.branch}, got ${branch}`);
	const headSha = await git.revparse(['HEAD']);
	if (progress.portable && headSha !== taskHead(progress))
		throw new AppError(
			'BASE_BRANCH_CHANGED',
			'Unexpected HEAD. Preserve all work and inspect vibe recover ' +
				progress.jiraKey +
				' --json before changing Git.'
		);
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

export async function retainBytes(data: Buffer, target: string) {
	await fs.ensureDir(path.dirname(target));
	if (await fs.pathExists(target)) {
		if (!(await fs.readFile(target)).equals(data)) throw new Error('Previously retained artifact differs');
		return;
	}
	const temporary = `${target}.${randomUUID()}.tmp`;
	await fs.writeFile(temporary, data, { flag: 'wx' });
	try {
		await fs.link(temporary, target);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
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
