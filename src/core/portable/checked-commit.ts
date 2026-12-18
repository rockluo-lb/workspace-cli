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

export async function completeCheckedCommit(
	root: string,
	branch: string,
	intent: CommitIntent,
	commit: () => Promise<unknown>,
	recheck: (head: string, files: string[]) => Promise<void>
) {
	const git = simpleGit(root);
	if ((await git.branchLocal()).current !== branch)
		throw new AppError('BASE_BRANCH_CHANGED', `Resume the checked commit on branch ${branch}`);
	let head = await git.revparse(['HEAD']);
	if (head === intent.parent) {
		if ((await git.raw(['write-tree'])).trim() !== intent.tree)
			throw new AppError(
				'COMMIT_TREE_CHANGED',
				'The staged tree no longer matches the checked commit intent; the host must restore the checked index'
			);
		await commit();
		head = await git.revparse(['HEAD']);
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
		const safe = async () =>
			(await git.branchLocal()).current === branch &&
			(await git.revparse(['HEAD'])) === head &&
			(await git.status()).isClean();
		if (
			!files.length ||
			!rewritten.length ||
			[...files, ...rewritten].some((f) => !intent.files.includes(f)) ||
			!(await safe())
		)
			throw new AppError(
				'COMMIT_TREE_CHANGED',
				'Commit changed paths outside the checked files or worktree changed. Preserve the commit and inspect git diff. Do not reset.'
			);
		await recheck(head, files);
		if (!(await safe()))
			throw new AppError(
				'COMMIT_TREE_CHANGED',
				'Branch or files changed during post-hook checks. Keep the commit for inspection.'
			);
	}
	return head;
}
