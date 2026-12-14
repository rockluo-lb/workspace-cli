import fs from 'fs-extra';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/core/create-app.js';
import { AppError } from '../../src/core/shared/errors.js';
import { resolveWorkspaceStateDir } from '../../src/core/shared/state-paths.js';
import { createTempDir, initGitRepo, useTempStateRoot } from '../helpers/test-env.js';

describe('state root initialization on the first task command', () => {
	afterEach(() => {
		delete process.env.VIBE_STATE_ROOT;
	});

	it('creates the root on the first run and reports it as created', async () => {
		const root = await createTempDir('vibe-init-first-');
		await initGitRepo(root);
		const stateBaseDir = path.join(await createTempDir('vibe-init-base-'), '.vibe');
		process.env.VIBE_STATE_ROOT = stateBaseDir;
		expect(await fs.pathExists(stateBaseDir)).toBe(false);

		const app = await createApp(root);
		expect(app.stateBase).toEqual({ baseDir: stateBaseDir, created: true, existingWorkspaces: [] });
		expect((await fs.stat(stateBaseDir)).isDirectory()).toBe(true);
		expect(await fs.pathExists(path.join(app.stateRoot, 'config.json'))).toBe(true);
	});

	it('reuses an existing root on later runs and keeps its task directories', async () => {
		const root = await createTempDir('vibe-init-reuse-');
		await initGitRepo(root);
		const stateBaseDir = await useTempStateRoot('vibe-init-existing-');
		const otherTask = path.join(stateBaseDir, 'workspaces', 'other-repo-0123456789ab', 'tasks', 'CRMCN-1234');
		await fs.ensureDir(otherTask);
		await fs.writeJson(path.join(otherTask, 'progress.json'), { jiraKey: 'CRMCN-1234' });

		const first = await createApp(root);
		expect(first.stateBase.created).toBe(false);
		// The workspace of the repository running the command is not in the snapshot:
		// it is created during this run, so counting it would overstate what the root kept.
		expect(first.stateBase.existingWorkspaces).toEqual(['other-repo-0123456789ab']);
		const second = await createApp(root);
		expect(second.stateBase.created).toBe(false);
		expect(second.stateBase.baseDir).toBe(stateBaseDir);
		// The second run sees the workspace the first one created alongside the foreign one.
		expect(second.stateBase.existingWorkspaces).toHaveLength(2);
		expect(second.stateBase.existingWorkspaces).toContain('other-repo-0123456789ab');
		expect(second.stateRoot).toBe(resolveWorkspaceStateDir(root, stateBaseDir));
		expect(await fs.readJson(path.join(otherTask, 'progress.json'))).toEqual({ jiraKey: 'CRMCN-1234' });
	});

	it('fails with STATE_ROOT_INVALID when a file occupies the root path', async () => {
		const root = await createTempDir('vibe-init-occupied-');
		await initGitRepo(root);
		const occupied = path.join(await createTempDir('vibe-init-file-'), '.vibe');
		await fs.writeFile(occupied, 'not a directory');
		process.env.VIBE_STATE_ROOT = occupied;

		const error = await createApp(root).then(
			() => null,
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(AppError);
		expect((error as AppError).code).toBe('STATE_ROOT_INVALID');
		expect(await fs.readFile(occupied, 'utf8')).toBe('not a directory');
	});
});