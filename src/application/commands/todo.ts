import path from 'node:path';
import { todoSchema, type Todo } from '../../contracts/todos.js';
import { AppError } from '../../core/shared/errors.js';
import { writeJsonAtomic } from '../../core/shared/fs-utils.js';
import { todoFile } from '../queries/todos.js';

// Both callers hold the task write lock and supply the latest local snapshot.
export async function updateTodo(
	dir: string,
	runId: string,
	items: Todo[],
	token: string,
	completion: Todo['completion']
) {
	const item = items.find((t) => t.token === token);
	if (!item || item.historical || !!item.completion === !!completion)
		throw new AppError('PLAN_INVALID', '待办已变化，请重新读取清单。');
	const updated = todoSchema.parse({ ...item, completion });
	const saved = items.filter((t) => t.completion && t.token !== token);
	if (completion) saved.push(updated);
	await writeJsonAtomic(path.join(dir, todoFile), { runId, items: saved });
	return updated;
}
