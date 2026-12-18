import type { Command } from 'commander';
import { realpath } from 'node:fs/promises';
import { updateTodo } from '../../application/commands/todo.js';
import { attemptsFor } from '../../application/queries/attempts.js';
import { inventory } from '../../application/queries/files.js';
import { taskTodos, todoFile } from '../../application/queries/todos.js';
import { AppError } from '../../core/shared/errors.js';
import { printValue, type AppContext } from '../runtime.js';
import { requireTaskEntry } from '../task-entry.js';

export function registerTodoCommand(program: Command, getApp: () => Promise<AppContext>) {
	program
		.command('todo <key>')
		.description('List deviations and design gaps or archive verified items')
		.option('--done <token>', 'Mark complete')
		.option('--note <text>', 'Resolution and verification evidence')
		.option('--reopen <token>', 'Reopen an item')
		.action(async (key: string, opts: { done?: string; note?: string; reopen?: string }) => {
			const app = await getApp();
			const { items, runId, dir } = await readTodos(app, key);
			const token = opts.done ?? opts.reopen;
			if (
				(opts.done !== undefined &&
					(opts.reopen !== undefined || !opts.note?.trim() || opts.note.trim().length > 1000)) ||
				(opts.done === undefined && opts.note !== undefined)
			)
				throw new AppError(
					'PLAN_INVALID',
					'Use --done TOKEN --note "RESULT AND EVIDENCE" (up to 1000 characters) or --reopen TOKEN.'
				);
			if (token === undefined) return printValue('TODO List', { items });
			printValue(
				'TODO List',
				await updateTodo(
					dir,
					runId,
					items,
					token,
					opts.done ? { by: 'host', at: new Date().toISOString(), note: opts.note! } : undefined
				)
			);
		});
}

export async function readTodos(app: AppContext, key: string) {
	const p = await requireTaskEntry(app, key);
	const runId = p.portable?.runId ?? p.runId;
	if (!runId) throw new AppError('PLAN_INVALID', 'The task has no run ID.');
	const dir = await realpath(app.taskStore.taskDir(key));
	const { files } = await inventory(dir);
	const { deviations } = await attemptsFor(dir, files, key, p.portable?.runId ?? null, []);
	const plan = await app.taskStore.loadPlan(key);
	const items = await taskTodos(dir, runId, plan?.spec, deviations, files.has(todoFile));
	return { items, runId, dir };
}
