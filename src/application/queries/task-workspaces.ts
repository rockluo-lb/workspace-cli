import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { keySchema } from '../../contracts/task-activity.js';
import { AppError } from '../../core/shared/errors.js';
import {
	listWorkspaceDirs,
	resolveStateBaseDir,
	resolveWorkspaceStateDir,
	workspaceId,
} from '../../core/shared/state-paths.js';
import { directory } from './files.js';

// Discover projects from validated task records. Never take a project path from the browser.
export async function taskWorkspaces(key?: string) {
	if (key !== undefined && !keySchema.safeParse(key).success)
		throw new AppError('INVALID_JIRA_KEY', 'Invalid Jira key');
	const names = await listWorkspaceDirs();
	if (!names.length) return [];
	const base = await realpath(resolveStateBaseDir());
	await directory(path.join(base, 'workspaces'));
	const matches: { root: string; id: string; name: string }[] = [];
	for (const name of names) {
		const workspace = path.join(base, 'workspaces', name);
		const tasks = path.join(workspace, 'tasks');
		let keys: string[];
		try {
			await directory(tasks);
			keys = key ? [key] : await readdir(tasks);
		} catch {
			continue;
		}
		for (const candidate of keys) {
			if (!keySchema.safeParse(candidate).success) continue;
			const file = path.join(tasks, candidate, 'progress.json');
			try {
				const stat = await lstat(file);
				if (
					!stat.isFile() ||
					stat.nlink !== 1 ||
					stat.size > 8 * 1024 * 1024 ||
					(await realpath(file)) !== file
				)
					continue;
				const { jiraKey, targetRoot } = JSON.parse(await readFile(file, 'utf8'));
				if (jiraKey !== candidate || typeof targetRoot !== 'string' || !path.isAbsolute(targetRoot)) continue;
				if (resolveWorkspaceStateDir(targetRoot, base) !== workspace) continue;
				await directory(targetRoot);
				matches.push({ root: targetRoot, id: workspaceId(targetRoot), name: path.basename(targetRoot) });
				break;
			} catch {
				// Missing, moved or unreadable workspaces cannot identify this task.
			}
		}
	}
	return matches;
}

export async function dashboardRoot(cwd: string, key?: string, workspace?: string) {
	if (!key) {
		if (workspace) throw new AppError('CAPABILITY_UNAVAILABLE', '--workspace requires a task ID.');
		return cwd;
	}
	const matches = await taskWorkspaces(key);
	const selected = workspace
		? matches.find((m) => m.id === workspace)
		: (matches.find((m) => m.root === cwd) ?? (matches.length === 1 ? matches[0] : undefined));
	if (selected) return selected.root;
	if (!matches.length)
		throw new AppError('STATE_CORRUPTED', `找不到 ${key}。请检查任务 ID、项目目录和 VIBE_STATE_ROOT。`);
	throw new AppError(
		'CAPABILITY_UNAVAILABLE',
		`请指定 ${key} 所属项目。\n` +
			matches.map((m) => `${m.name}  vibe dashboard ${key} --workspace ${m.id}`).join('\n')
	);
}
