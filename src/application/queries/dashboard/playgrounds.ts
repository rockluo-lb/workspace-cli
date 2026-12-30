import type { Summary } from '../../../contracts/dashboard.js';
import { playgroundProject } from '../../../core/shared/playground.js';
import { dashboardQueries } from '../dashboard.js';
import { taskWorkspaces } from '../task-workspaces.js';

export async function dashboardPlayground() {
	if (process.env.VIBE_STATE_ROOT || !process.getuid) return;
	return playgroundProject().catch(() => undefined);
}

export async function playgroundTasks(): Promise<Summary[]> {
	const project = await dashboardPlayground();
	if (!project) return [];
	try {
		const queries = await dashboardQueries(project.root, false, false, project.base);
		const { tasks } = await queries.projectTasks();
		return tasks
			.filter((t) => t.jiraKey.startsWith('PLAY-'))
			.map((t) => ({ ...t, project: 'Mock 演练', canDelete: false }))
			.sort((a, b) => (b.latest?.at ?? '').localeCompare(a.latest?.at ?? ''));
	} catch {
		return [];
	}
}

export async function playgroundWorkspace(key?: string, workspace?: string) {
	if (!key?.startsWith('PLAY-')) return;
	// Preserve normal project selection when the same key exists in a real workspace.
	if (!workspace && (await taskWorkspaces(key)).length) return;
	const match = (await playgroundTasks()).find(
		(task) => task.jiraKey === key && (!workspace || workspace === task.workspace)
	);
	return match?.workspace;
}

export async function playgroundDetail(workspace: string, key: string) {
	if (!key.startsWith('PLAY-')) return;
	const group = await dashboardPlayground();
	if (!group || group.workspace !== workspace) return;
	const queries = await dashboardQueries(group.root, false, false, group.base);
	const result = await queries.get(key);
	result.task.canDelete = false;
	result.task.playground = true;
	if (result.task.pendingDecision?.digest)
		result.task.pendingDecision.instruction = 'Mock 任务只读。请在原宿主对话或演练工作台确认。';
	return result;
}
