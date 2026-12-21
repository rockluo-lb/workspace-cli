import { realpath } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import type { todoInput } from '../../contracts/dashboard.js';
import { acquireWriteLock } from '../../core/state/write-lock.js';
import { dashboardQueries } from '../queries/dashboard.js';
import { taskWorkspaces } from '../queries/task-workspaces.js';
import { updateTodo } from './todo.js';

export class TodoConflict extends Error {}
export async function changeTodo(key: string, input: z.infer<typeof todoInput>) {
	const matches = (await taskWorkspaces(key)).filter((w) => w.id === input.workspace);
	if (matches.length !== 1) throw new TodoConflict();
	const queries = await dashboardQueries(matches[0]!.root);
	const tasks = await realpath(queries.tasksDir);
	const release = await acquireWriteLock(path.dirname(tasks), key);
	try {
		const { task } = await queries.fresh(key);
		const item = task.todos.find((t) => t.token === input.token);
		if (
			task.runId !== input.runId ||
			task.revision !== input.revision ||
			!item ||
			item.historical ||
			!!item.completion === input.done
		)
			throw new TodoConflict();
		await updateTodo(
			path.join(tasks, key),
			input.runId,
			task.todos,
			input.token,
			input.done ? { at: new Date().toISOString(), by: 'human', note: '已人工确认并完成' } : undefined
		);
	} finally {
		await release();
	}
}
