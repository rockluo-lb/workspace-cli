import { lstat, mkdir, readFile, rm, unlink } from 'node:fs/promises';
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

export async function retryEmptyTurn(
	marker: string,
	turn: string,
	event: { hook_event_name: string; prompt?: string; last_assistant_message?: string | null },
	key: string,
	eligible: boolean
) {
	const file = marker + '.turn';
	if (event.hook_event_name === 'UserPromptSubmit') {
		if (!eligible || event.prompt?.trim() !== '继续执行 ' + key) {
			await rm(file, { force: true });
			return 'not-requested';
		}
		await writeTextAtomic(file, hash(turn));
		return 'requested';
	}
	if ((await readFile(file, 'utf8').catch(() => undefined)) !== hash(turn)) return 'not-requested';
	// Consume before emitting a continuation, including when the host retries a Stop delivery.
	await unlink(file);
	if (!eligible || event.last_assistant_message === undefined || event.last_assistant_message?.trim())
		return 'finished';
	console.log(
		JSON.stringify({
			decision: 'block',
			reason: 'The last reply was empty. Recheck the current Vibe task and report its next step or blocker in Chinese. Respect pauses. This reminder grants no approval.',
		})
	);
	return 'retry-empty';
}
