import { realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import type { DeleteTaskInput } from '../../contracts/dashboard.js';
import { resolveStateBaseDir, resolveWorkspaceStateDir } from '../../core/shared/state-paths.js';
import { acquireWriteLock } from '../../core/state/write-lock.js';
import { dashboardQueries } from '../queries/dashboard.js';
import { directory } from '../queries/files.js';
import { taskWorkspaces } from '../queries/task-workspaces.js';

export class TaskDeleteConflict extends Error {}

export async function deleteTask(key: string, input: DeleteTaskInput) {
	const matches = (await taskWorkspaces(key)).filter((item) => item.id === input.workspace);
	const stale = () => new TaskDeleteConflict('任务已变化或不存在，请刷新列表后重新确认。');
	if (matches.length !== 1) throw stale();
	const root = matches[0]!.root;
	const state = resolveWorkspaceStateDir(root, await realpath(resolveStateBaseDir()));
	const release = await acquireWriteLock(state, key);
	try {
		const queries = await dashboardQueries(root);
		const { task } = await queries.fresh(key).catch(() => {
			throw stale();
		});
		if (!task.canDelete) throw new TaskDeleteConflict('当前有执行中的 Agent，请等待派发结束后再删除。');
		if (task.runId !== input.runId || task.revision !== input.revision) throw stale();
		// Only remove the current task. Prior runs, shared memory and the project stay outside this directory.
		const dir = path.join(state, 'tasks', key);
		await directory(dir);
		await rm(dir, { recursive: true });
	} finally {
		await release();
	}
}
