import { lstat, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { workspaceId } from './state-paths.js';

export function playgroundPath() {
	return path.join(tmpdir(), 'vibe-playground-' + (process.getuid?.() ?? 'local'));
}

export async function playgroundProject() {
	const home = await realpath(playgroundPath());
	if (path.dirname(home) !== (await realpath(tmpdir())) || !path.basename(home).startsWith('vibe-playground-'))
		throw Error('Invalid playground path');
	const root = path.join(home, 'workspace');
	const base = path.join(home, 'state');
	for (const dir of [home, root, base]) {
		const stat = await lstat(dir);
		if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077)))
			throw Error('Not a private playground');
	}
	for (const name of ['play', 'vibe'])
		if (!(await lstat(path.join(root, name))).isFile()) throw Error('Invalid playground launcher');
	return { root, base, workspace: workspaceId(root) };
}
