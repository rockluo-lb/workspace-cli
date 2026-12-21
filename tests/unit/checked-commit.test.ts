import fs from 'fs-extra';
import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { completeCheckedCommit, readCommitIntent, recordCommitIntent } from '../../src/core/portable/checked-commit.js';
import { createTempDir, initGitRepo, run } from '../helpers/test-env.js';

let repo: string;
const git = (...args: string[]) => run('git', args, repo);
const stage = async (file = 'README.md') => {
	await fs.appendFile(path.join(repo, file), 'edit\n');
	git('add', file);
};
beforeEach(async () => {
	const dir = await createTempDir('checked-');
	repo = path.join(dir, 'repo');
	await fs.mkdir(repo);
	await initGitRepo(repo);
	await stage();
	return () => fs.remove(dir);
});
async function prepare() {
	const file = path.join(repo, '..', 'intent.json');
	const message = 'Edit readme';
	const intent = await recordCommitIntent(file, repo, 1, message, git('rev-parse', 'HEAD'), 'plan', ['README.md']);
	const commit = vi.fn(async () => git('commit', '-m', message));
	const recheck = vi.fn(async () => {});
	const finish = () => completeCheckedCommit(repo, 'main', intent, commit, recheck);
	return { file, intent, finish, commit, recheck };
}
it('recovers a completed commit without repeating it', async () => {
	const { file, intent, finish, commit, recheck } = await prepare();
	expect(await readCommitIntent(file)).toEqual(intent);
	const head = await finish();
	expect(await finish()).toBe(head);
	expect(commit).toHaveBeenCalledTimes(1);
	expect(recheck).not.toHaveBeenCalled();
});
it('refuses a different index or branch before writing', async () => {
	const { finish, commit } = await prepare();
	await stage();
	await expect(finish()).rejects.toMatchObject({ code: 'COMMIT_TREE_CHANGED' });
	git('switch', '-c', 'other');
	await expect(finish()).rejects.toMatchObject({ code: 'BASE_BRANCH_CHANGED' });
	expect(commit).not.toHaveBeenCalled();
});
it('rechecks hook rewrites within scope and detects drift during the recheck', async () => {
	const { finish, commit, recheck } = await prepare();
	commit.mockImplementationOnce(async () => {
		await stage();
		return git('commit', '-m', 'Edit readme');
	});
	recheck.mockImplementationOnce(async () => {
		await fs.appendFile(path.join(repo, 'README.md'), 'post-check');
	});
	await expect(finish()).rejects.toThrow(/during post-hook/);
	expect(recheck).toHaveBeenCalledWith(git('rev-parse', 'HEAD'), ['README.md']);
	expect(git('status', '--short')).toContain('README.md');
});
it('preserves an unexpected commit without silently approving unrelated paths', async () => {
	const { finish, commit, recheck } = await prepare();
	await stage('new.txt');
	git('commit', '-m', 'Edit readme');
	const head = git('rev-parse', 'HEAD');
	await expect(finish()).rejects.toThrow(/outside the checked files/);
	expect(git('rev-parse', 'HEAD')).toBe(head);
	expect(commit).not.toHaveBeenCalled();
	expect(recheck).not.toHaveBeenCalled();
});
