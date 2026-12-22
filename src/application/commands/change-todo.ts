import type { z } from 'zod';
import type { todoInput } from '../../contracts/dashboard.js';
import { createQueryApp } from '../../core/create-app.js';
import { acquireWriteLock } from '../../core/state/write-lock.js';
import { currentActivity } from '../queries/activity.js';
import { taskWorkspaces } from '../queries/task-workspaces.js';
import { activityTodos } from '../queries/todos.js';
import { updateTodo } from './todo.js';

export class TodoConflict extends Error {}
export async function changeTodo(key: string, input: z.infer<typeof todoInput>) {
	const matches = (await taskWorkspaces(key)).filter((w) => w.id === input.workspace);
	if (matches.length !== 1) throw new TodoConflict();
	const root = matches[0]!.root;
	const app = await createQueryApp(root);
	const release = await acquireWriteLock(app.stateRoot, key);
	try {
		const task = await currentActivity(root, app, key);
		const todos = await activityTodos(task);
		const item = todos.find((t) => t.token === input.token);
		if (
			task.runId !== input.runId ||
			task.revision !== input.revision ||
			!item ||
			item.historical ||
			!!item.completion === input.done
		)
			throw new TodoConflict();
		await updateTodo(
			task.dir,
			input.runId,
			todos,
			input.token,
			input.done ? { at: new Date().toISOString(), by: 'human', note: '已人工确认并完成' } : undefined
		);
	} finally {
		await release();
	}
}
