import { taskTodos, todoFile } from '../../core/state/todos.js';
import type { Activity } from './activity.js';

export { taskTodos, todoFile, type ReportedDeviation } from '../../core/state/todos.js';

export function activityTodos({
	dir,
	runId,
	plan,
	deviations,
	files,
}: Pick<Activity, 'dir' | 'runId' | 'plan' | 'deviations' | 'files'>) {
	return taskTodos(dir, runId, plan?.spec, deviations, files.has(todoFile));
}
