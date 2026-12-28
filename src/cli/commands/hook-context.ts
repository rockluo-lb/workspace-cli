import { lstat, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hash } from '../../core/portable/artifacts.js';
import { writeTextAtomic } from '../../core/shared/fs-utils.js';

export async function hookMarker(workspace: string, session: string, run: string) {
	const uid = process.getuid?.();
	const dir = path.join(tmpdir(), 'vibe-hooks-' + (uid ?? 'local'));
	await mkdir(dir, { mode: 0o700, recursive: true });
	const stat = await lstat(dir);
	if (!stat.isDirectory() || (uid !== undefined && (stat.uid !== uid || (stat.mode & 0o077) !== 0)))
		throw Error('Unsafe hook directory');
	return path.join(dir, hash(JSON.stringify([workspace, session, run])));
}

// Codex retains injected developer context across resumes, but compaction can discard it.
export async function repeatedContext(marker: string, source: string | undefined, context: string) {
	const digest = hash(context);
	if (source === 'resume' && (await readFile(marker, 'utf8').catch(() => undefined)) === digest) return true;
	await writeTextAtomic(marker, digest);
	return false;
}
