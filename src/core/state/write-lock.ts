import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import { hash } from '../portable/artifacts.js';
import { writeJsonAtomic } from '../shared/fs-utils.js';
import { AppError } from '../shared/errors.js';

export class WorkspaceBusy extends AppError {
	constructor() {
		super(
			'CAPABILITY_UNAVAILABLE',
			'Another Vibe command is updating this task or cleaning the workspace. Retry after it finishes.'
		);
	}
}

async function acquire(file: string) {
	try {
		return await lockfile.lock(file, { realpath: false, retries: { retries: 3, minTimeout: 30, maxTimeout: 100 } });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ELOCKED') throw new WorkspaceBusy();
		throw error;
	}
}

function lockDir(root: string) {
	return path.join(path.dirname(path.dirname(root)), '.locks', path.basename(root));
}

function controlFile(root: string, key: string) {
	return path.join(lockDir(root), hash(key) + '.host');
}

async function ownerOf(file: string) {
	const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (text === undefined) return;
	const { pid, owner } = JSON.parse(text);
	if (!Number.isSafeInteger(pid) || pid < 1 || typeof owner !== 'string') throw new WorkspaceBusy();
	try {
		process.kill(pid, 0);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw new WorkspaceBusy();
		// Admission holds the workspace lock. A former child cannot write with a retired token.
		await unlink(file);
		return;
	}
	return owner as string;
}

export async function claimHostControl(root: string, key: string) {
	const release = await acquireWriteLock(root, key);
	const token = randomUUID();
	const file = controlFile(root, key);
	try {
		await writeJsonAtomic(file, { pid: process.pid, owner: hash(token) });
	} finally {
		await release();
	}
	return {
		token,
		async release() {
			const unlock = await acquireWriteLock(root, key, token);
			try {
				await unlink(file);
			} finally {
				await unlock();
			}
		},
	};
}

// Keep locks outside the tree removed by clean. The workspace lock serializes
// task admission with clean, while independent tasks can still run in parallel.
export async function acquireWriteLock(stateRoot: string, key?: string, token?: string) {
	const dir = lockDir(stateRoot);
	await mkdir(dir, { recursive: true });
	const release = await acquire(path.join(dir, 'workspace'));
	let exclusive = false;
	try {
		if (key) {
			const unlock = await acquire(path.join(dir, hash(key)));
			try {
				const owner = await ownerOf(controlFile(stateRoot, key));
				if (owner !== (token ? hash(token) : undefined)) throw new WorkspaceBusy();
				return unlock;
			} catch (error) {
				await unlock();
				throw error;
			}
		}
		if (token) throw new WorkspaceBusy();
		for (const entry of await readdir(dir)) {
			if (entry.endsWith('.host') && (await ownerOf(path.join(dir, entry)))) throw new WorkspaceBusy();
			if (!/^[a-f0-9]{64}\.lock$/.test(entry)) continue;
			if (await lockfile.check(path.join(dir, entry.slice(0, -5)), { realpath: false }))
				throw new WorkspaceBusy();
		}
		exclusive = true;
		return release;
	} finally {
		if (!exclusive) await release();
	}
}
