import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { workspaceId } from './state-paths.js';

export function playgroundPath() {
	// Resolve from the CLI checkout even when the dashboard runs in another project.
	const repo = path.resolve(import.meta.dirname, import.meta.url.endsWith('.ts') ? '../../..' : '../../../..');
	return path.resolve(process.env.VIBE_STATE_ROOT || path.join(repo, '.vibe'), 'playground');
}

export async function playgroundProject() {
	const home = path.join(await realpath(path.dirname(playgroundPath())), 'playground');
	const root = path.join(home, 'workspace');
	const base = path.join(home, 'state');
	for (const dir of [home, root, base]) {
		const stat = await lstat(dir);
		if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077)))
			throw Error('Not a private playground');
	}
	for (const name of ['play', 'vibe', '.git'])
		if (!(await lstat(path.join(root, name))).isFile()) throw Error('Invalid playground worktree');
	return { root, base, workspace: workspaceId(root) };
}
