import fs from 'fs-extra';
import path from 'node:path';
import { onTestFinished, vi } from 'vitest';
import { dashboardQueries } from '../../../../src/application/queries/dashboard.js';
import { resolveSpec } from '../../../../src/core/contracts/task-spec.js';
import { createQueryApp } from '../../../../src/core/create-app.js';
import { workspaceId } from '../../../../src/core/shared/state-paths.js';
import type { ProgressState } from '../../../../src/core/shared/types.js';
import { createTempDir } from '../../../helpers/test-env.js';

export const key = 'PJ-1';
export async function dashboardFixture() {
	const cwd = await fs.realpath(await createTempDir('dashboard-'));
	vi.stubEnv('VIBE_STATE_ROOT', path.join(cwd, 'state'));
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await fs.remove(cwd);
	});
	async function project(name: string, overrides: Partial<ProgressState> = {}) {
		const root = path.join(cwd, name);
		await fs.mkdir(root);
		const { taskStore, stateRoot } = await createQueryApp(root);
		const progress: ProgressState = {
			jiraKey: key,
			targetRoot: root,
			runId: 'run1',
			status: 'planned',
			branch: 'feat',
			commits: [],
			completedSteps: [],
			statusHistory: [{ status: 'planned', at: '2026-01-01T00:00:00Z' }],
			...overrides,
		};
		await taskStore.saveIssue(key, { key, summary: name, links: [], labels: [], acceptanceCriteria: ['保存'] });
		await taskStore.saveProgress(key, progress);
		await taskStore.savePlan(key, {
			jiraKey: key,
			branch: 'feat',
			steps: [],
			summary: '编辑',
			assumptions: [],
			risks: [],
			spec: resolveSpec({
				objective: '编辑',
				deviations: [{ id: 'gap', expected: '空状态', observed: '缺少设计稿', disposition: '确认交互' }],
			}),
		});
		const queries = await dashboardQueries(root);
		return {
			root,
			stateRoot,
			workspace: workspaceId(root),
			queries,
			dir: path.join(queries.tasksDir, key),
			taskStore,
			progress,
		};
	}
	return { cwd, project };
}
