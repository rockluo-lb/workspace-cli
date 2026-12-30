import fs from 'fs-extra';
import { simpleGit } from 'simple-git';
import { AppError } from '../shared/errors.js';
import { writeOnce } from './artifacts.js';

export interface CommitIntent {
	step: number;
	parent: string;
	tree: string;
	message: string;
	planHash: string;
	files: string[];
}

export async function readCommitIntent(file: string): Promise<CommitIntent | undefined> {
	if (await fs.pathExists(file)) return fs.readJson(file);
}

export async function recordCommitIntent(
	file: string,
	root: string,
	step: number,
	message: string,
	expectedParent: string,
	planHash: string,
	files: string[]
) {
	const git = simpleGit(root);
	const parent = await git.revparse(['HEAD']);
	if (parent !== expectedParent)
		throw new AppError('BASE_BRANCH_CHANGED', 'HEAD changed after the checked coding result');
	const tree = await git.raw(['write-tree']);
	const intent = { planHash, files, step, parent, tree: tree.trim(), message };
	await writeOnce(file, intent);
	return intent;
}

async function unchanged(root: string, branch: string, head: string) {
	const git = simpleGit(root);
	return (
		(await git.branchLocal()).current === branch &&
		(await git.revparse(['HEAD'])) === head &&
		(await git.status()).isClean()
	);
}

export async function inspectCheckedCommit(root: string, branch: string, intent: CommitIntent) {
	const git = simpleGit(root);
	if ((await git.branchLocal()).current !== branch)
		throw new AppError('BASE_BRANCH_CHANGED', `Resume the checked commit on branch ${branch}`);
	const head = await git.revparse(['HEAD']);
	if (head === intent.parent) {
		if ((await git.raw(['diff', '--cached', '--no-renames', '--name-only', '-z', intent.tree, '--'])).length)
			throw new AppError(
				'COMMIT_TREE_CHANGED',
				'The staged tree no longer matches the checked commit intent; the host must restore the checked index'
			);
		return { state: 'staged' as const, head };
	}
	const parents = (await git.raw(['rev-list', '--parents', '-n', '1', 'HEAD'])).trim().split(' ');
	const tree = await git.revparse(['HEAD^{tree}']);
	const message = (await git.raw(['show', '-s', '--format=%B', 'HEAD'])).trimEnd();
	if (parents.length !== 2 || parents[1] !== intent.parent || message !== intent.message.trimEnd())
		throw new AppError(
			'COMMIT_TREE_CHANGED',
			'HEAD does not match the checked commit intent; the host must inspect and restore the intended commit state'
		);
	if (tree !== intent.tree) {
		const changed = async (ref: string) =>
			(await git.raw(['diff', '--no-renames', '--name-only', '-z', ref, head])).split('\0').filter(Boolean);
		const files = await changed(intent.parent);
		const rewritten = await changed(intent.tree);
		if (
			!files.length ||
			!rewritten.length ||
			[...files, ...rewritten].some((f) => !intent.files.includes(f)) ||
			!(await unchanged(root, branch, head))
		)
			throw new AppError(
				'COMMIT_TREE_CHANGED',
				'Commit changed paths outside the checked files or worktree changed. Preserve the commit and inspect git diff. Do not reset.'
			);
		return { state: 'recheck' as const, head, files };
	}
	return { state: 'committed' as const, head };
}

export async function completeCheckedCommit(
	root: string,
	branch: string,
	intent: CommitIntent,
	commit: () => Promise<unknown>,
	recheck: (head: string, files: string[]) => Promise<void>
) {
	let inspection = await inspectCheckedCommit(root, branch, intent);
	if (inspection.state === 'staged') {
		// Writing the index tree belongs only to execution, never to read-only recovery.
		if ((await simpleGit(root).raw(['write-tree'])).trim() !== intent.tree)
			throw new AppError('COMMIT_TREE_CHANGED', 'Staged tree changed before commit');
		await commit();
		inspection = await inspectCheckedCommit(root, branch, intent);
		if (inspection.state === 'staged') throw new AppError('COMMIT_TREE_CHANGED', 'Commit did not advance HEAD');
	}
	if (inspection.state === 'recheck') {
		await recheck(inspection.head, inspection.files);
		if (!(await unchanged(root, branch, inspection.head)))
			throw new AppError(
				'COMMIT_TREE_CHANGED',
				'Branch or files changed during post-hook checks. Keep the commit for inspection.'
			);
	}
	return inspection.head;
}
