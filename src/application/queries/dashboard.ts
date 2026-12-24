import path from 'node:path';
import { keySchema, overviewTaskSchema, type Summary } from '../../contracts/dashboard.js';
import { createQueryApp } from '../../core/create-app.js';
import { workspaceId } from '../../core/shared/state-paths.js';
import { readUsage } from '../../core/state/host-usage.js';
import { hasHostControl } from '../../core/state/write-lock.js';
import { redactTask, toDashboardOverview, toDashboardSummary, toDashboardTask } from '../transforms/dashboard/task.js';

import { inventory, readArtifact, redact } from './files.js';
import { taskWorkspaces } from './task-workspaces.js';
import { activityTodos } from './todos.js';

import { acceptanceDetails } from './acceptance.js';
import { activityReader, type Activity } from './activity.js';
import { addScreenshotLinks, taskArtifacts } from './dashboard/artifacts.js';
import { taskGuidance } from './status.js';

async function localRecords(task: Activity, detail: boolean) {
	const { dir, runId, files, warnings } = task;
	const usage =
		detail && runId && files.has('host-usage.json')
			? await readUsage(dir, runId).catch(() => {
					warnings.push('工具使用记录暂不可读。');
					return undefined;
				})
			: undefined;
	const todos = await activityTodos(task).catch(() => {
		warnings.push('待办记录暂不可读，已暂停清单操作，请检查本机归档文件。');
		return [];
	});

	return { usage, todos };
}

class SnapshotChanged extends Error {}

export async function dashboardQueries(root: string, approvalsEnabled = false, feedbackEnabled = false) {
	const app = await createQueryApp(root);
	const { taskStore, orchestrator } = app;
	const { readActivity, canonicalTasks, tasksDir, run } = activityReader(root, app);
	async function readView(key: string, detail: boolean) {
		const taskData = await readActivity(key, 'read');
		const hosted = await hasHostControl(app.stateRoot, key);
		const { matrix, acceptance } = acceptanceDetails(taskData, detail && feedbackEnabled && !hosted);
		const guidance = await taskGuidance(orchestrator, taskData, acceptance);
		const records = await localRecords(taskData, detail);
		return {
			taskData,
			view: {
				matrix,
				acceptance,
				...guidance,
				hosted,
				approvalsEnabled: approvalsEnabled && !hosted,
				...records,
			},
		};
	}
	async function checkRevision(task: Activity) {
		if ((await inventory(task.dir)).revision !== task.inventoryRevision) throw new SnapshotChanged();
	}
	async function summary(key: string) {
		const { taskData, view } = await readView(key, false);
		const row = overviewTaskSchema.parse({
			...toDashboardSummary(taskData, view),
			workspace: workspaceId(root),
			project: path.basename(root),
		});
		await checkRevision(taskData);
		return redactTask(row);
	}
	async function snapshot(key: string) {
		const { taskData, view } = await readView(key, true);
		const { dir, files, runId, attempts } = taskData;
		const { artifacts, available } = taskArtifacts(key, runId, files, attempts, view.displayStatus);
		const parsed = toDashboardTask(taskData, { ...view, artifacts });
		await addScreenshotLinks(taskData, parsed.matrix).catch(() =>
			parsed.warnings.push('补充截图对照无法核实，已隐藏。')
		);
		await checkRevision(taskData);
		const task = redactTask(parsed);
		return {
			task,
			async artifact(id: string) {
				const name = available.get(id);
				if (!name) throw Error('Unknown evidence');
				return readArtifact(dir, name, files.get(name)!);
			},
		};
	}
	// Only share in-flight reads.
	const reading = new Map<string, ReturnType<typeof snapshot>>();
	async function fresh<T>(key: string, read: (key: string) => Promise<T>) {
		for (let attempt = 0; ; attempt++) {
			try {
				return await read(key);
			} catch (error) {
				if (attempt >= 4 || (attempt > 0 && !(error instanceof SnapshotChanged))) throw error;
				await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
			}
		}
	}
	function get(key: string) {
		const current = reading.get(key);
		if (current) return current;
		const pending = fresh(key, snapshot).finally(() => reading.delete(key));
		reading.set(key, pending);
		return pending;
	}
	async function projectTasks() {
		const tasks: Summary[] = [];
		const unreadable: string[] = [];
		const keys = await canonicalTasks().then(
			() => taskStore.listTaskKeys(),
			(error) => {
				if (error.code === 'ENOENT') return [];
				throw error;
			}
		);
		for (const key of keys) {
			if (!keySchema.safeParse(key).success) continue;
			try {
				tasks.push(await fresh(key, summary));
			} catch {
				unreadable.push(redact(path.basename(root)) + ' / ' + key);
			}
		}
		return { tasks, unreadable };
	}
	async function overview() {
		const { tasks, unreadable } = await projectTasks();
		for (const project of await taskWorkspaces()) {
			if (project.root === root) continue;
			try {
				const other = await dashboardQueries(project.root);
				const rows = await other.projectTasks();
				tasks.push(...rows.tasks);
				unreadable.push(...rows.unreadable);
			} catch {
				unreadable.push(redact(project.name));
			}
		}
		return toDashboardOverview({
			tasks,
			unreadable,
			workspace: workspaceId(root),
			name: redact(path.basename(root)),
			approvalsEnabled,
			feedbackEnabled,
		});
	}
	return { get, overview, projectTasks, tasksDir, run };
}
