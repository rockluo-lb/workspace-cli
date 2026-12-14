import fs from 'fs-extra';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveWorkspaceStateDir } from '../../src/core/shared/state-paths.js';
import { FileTaskStore } from '../../src/core/state/task-store.js';
import { createTempDir } from '../helpers/test-env.js';

describe('task store', () => {
	it('persists task artifacts atomically', async () => {
		const rootDir = await createTempDir('vibe-store-');
		const stateRoot = resolveWorkspaceStateDir(rootDir, await createTempDir('vibe-store-state-'));
		const store = new FileTaskStore(stateRoot);
		await store.saveProgress('CRMCN-1', {
			jiraKey: 'CRMCN-1',
			branch: 'feat/CRMCN-1',
			completedSteps: [],
			commits: [],
			status: 'initialized',
		});
		await store.writeTaskFile('CRMCN-1', 'plan.md', '# Plan');
		const progress = await store.loadProgress('CRMCN-1');
		expect(progress?.branch).toBe('feat/CRMCN-1');
		expect(await fs.pathExists(path.join(stateRoot, 'tasks/CRMCN-1/plan.md'))).toBe(true);
	});

	it('restores the active directory if initialization fails and permits a retry', async () => {
		const store = new FileTaskStore(await createTempDir('vibe-store-restart-'));
		const key = 'PJ-1';
		const old = await store.writeTaskFile(key, 'plan.md', 'first');
		await expect(
			store.startRun(key, async () => {
				expect(await fs.pathExists(old)).toBe(false);
				await store.writeTaskFile(key, 'partial.md', 'partial');
				throw new Error('initialization failed');
			})
		).rejects.toThrow('initialization failed');
		expect(await fs.readFile(old, 'utf8')).toBe('first');
		expect(await fs.pathExists(path.join(store.taskDir(key), 'partial.md'))).toBe(false);
		await store.startRun(key, () => store.writeTaskFile(key, 'plan.md', 'second'));
		expect(await fs.readFile(old, 'utf8')).toBe('second');
	});

	it('rejects overlapping starts for the same key without blocking another key', async () => {
		const store = new FileTaskStore(await createTempDir('vibe-store-overlap-'));
		await store.startRun('PJ-1', async () => {
			const file = await store.writeTaskFile('PJ-1', 'plan.md', 'first');
			await expect(store.startRun('PJ-1', async () => 'second')).rejects.toMatchObject({ code: 'EEXIST' });
			await expect(store.startRun('PJ-2', async () => 'other')).resolves.toBe('other');
			expect(await fs.readFile(file, 'utf8')).toBe('first');
		});
	});

	it('clears the entire workspace state directory', async () => {
		const rootDir = await createTempDir('vibe-store-clean-');
		const stateRoot = resolveWorkspaceStateDir(rootDir, await createTempDir('vibe-store-clean-state-'));
		const store = new FileTaskStore(stateRoot);
		await store.saveProgress('CRMCN-1', {
			jiraKey: 'CRMCN-1',
			branch: 'feat/CRMCN-1',
			completedSteps: [],
			commits: [],
			status: 'initialized',
		});

		await expect(store.clearStateDir()).resolves.toBe(true);
		await expect(fs.pathExists(stateRoot)).resolves.toBe(false);
	});

	it('returns false when the workspace state directory does not exist', async () => {
		const rootDir = await createTempDir('vibe-store-empty-');
		const stateRoot = resolveWorkspaceStateDir(rootDir, await createTempDir('vibe-store-empty-state-'));
		const store = new FileTaskStore(stateRoot);

		await expect(store.clearStateDir()).resolves.toBe(false);
	});
});
