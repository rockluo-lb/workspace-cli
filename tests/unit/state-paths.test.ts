import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/core/shared/errors.js';
import {
	ensureStateBaseDir,
	listWorkspaceDirs,
	preferredStateBaseDir,
	resolveStateBaseDir,
	resolveWorkspaceStateDir,
	workspaceId,
} from '../../src/core/shared/state-paths.js';
import { createTempDir } from '../helpers/test-env.js';

describe('state base directory', () => {
	const previous = process.env.VIBE_STATE_ROOT;

	beforeEach(() => {
		delete process.env.VIBE_STATE_ROOT;
	});

	afterEach(() => {
		if (previous === undefined) {
			delete process.env.VIBE_STATE_ROOT;
		} else {
			process.env.VIBE_STATE_ROOT = previous;
		}
	});

	it('always resolves ~/.vibe, with no platform fallback', () => {
		expect(preferredStateBaseDir()).toBe(path.join(os.homedir(), '.vibe'));
		expect(resolveStateBaseDir()).toBe(path.join(os.homedir(), '.vibe'));
	});

	it('lets VIBE_STATE_ROOT replace the state root', () => {
		process.env.VIBE_STATE_ROOT = '/tmp/vibe-override';
		expect(resolveStateBaseDir()).toBe(path.resolve('/tmp/vibe-override'));
	});

	it('creates the state root when it is missing', async () => {
		const target = path.join(await createTempDir('vibe-ensure-'), 'nested', '.vibe');
		expect(await fs.pathExists(target)).toBe(false);
		expect(await ensureStateBaseDir(target)).toEqual({ baseDir: target, created: true, existingWorkspaces: [] });
		expect((await fs.stat(target)).isDirectory()).toBe(true);
	});

	it('keeps an existing state root and every task directory inside it', async () => {
		const baseDir = await createTempDir('vibe-existing-');
		const taskDir = path.join(baseDir, 'workspaces', 'crm-sales-frontend-3f1a2b3c9d0e', 'tasks', 'CRMCN-1234');
		await fs.ensureDir(taskDir);
		await fs.writeJson(path.join(taskDir, 'progress.json'), { jiraKey: 'CRMCN-1234' });

		expect(await ensureStateBaseDir(baseDir)).toEqual({
			baseDir,
			created: false,
			existingWorkspaces: ['crm-sales-frontend-3f1a2b3c9d0e'],
		});
		expect((await fs.stat(baseDir)).isDirectory()).toBe(true);
		expect(await fs.pathExists(path.join(taskDir, 'progress.json'))).toBe(true);
	});

	it('refuses to replace a file that occupies the state root path', async () => {
		const occupied = path.join(await createTempDir('vibe-occupied-'), '.vibe');
		await fs.writeFile(occupied, 'not a directory');

		const error = await ensureStateBaseDir(occupied).then(
			() => null,
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(AppError);
		expect((error as AppError).code).toBe('STATE_ROOT_INVALID');
		expect(await fs.readFile(occupied, 'utf8')).toBe('not a directory');
	});

	it('lists the workspace directories already under the root', async () => {
		const baseDir = await createTempDir('vibe-list-');
		expect(await listWorkspaceDirs(baseDir)).toEqual([]);

		await fs.ensureDir(path.join(baseDir, 'workspaces', 'workspace-cli-c798a808e7fe'));
		await fs.ensureDir(path.join(baseDir, 'workspaces', 'phoenix-operation-1a2b3c4d5e6f'));
		await fs.writeFile(path.join(baseDir, 'workspaces', 'lessons.json'), '{}');
		expect(await listWorkspaceDirs(baseDir)).toEqual(['phoenix-operation-1a2b3c4d5e6f', 'workspace-cli-c798a808e7fe']);
	});

	it('scopes each repository under workspaces/<repo>-<hash>', async () => {
		const baseDir = await createTempDir('vibe-scope-');
		const rootDir = path.join(baseDir, 'My Repo');
		expect(resolveWorkspaceStateDir(rootDir, baseDir)).toBe(
			path.join(baseDir, 'workspaces', `my-repo-${workspaceId(rootDir)}`),
		);
	});
});