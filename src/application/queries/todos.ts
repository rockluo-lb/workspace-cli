import { taskTodos } from '../../core/state/todos.js';
import type { Activity } from './activity.js';

export { taskTodos, todoFile, type ReportedDeviation } from '../../core/state/todos.js';

export function activityTodos({
	dir,
	runId,
	plan,
	deviations,
}: Pick<Activity, 'dir' | 'runId' | 'plan' | 'deviations'>) {
	return taskTodos(dir, runId, plan?.spec, deviations);
}

export function summaryTodos(task: Activity) {
	return activityTodos(task).catch(() => {
		task.warnings.push('待办记录暂不可读，已暂停清单操作，请检查本机归档文件。');
		return undefined;
	});
}
