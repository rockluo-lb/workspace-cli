import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import { hash } from '../portable/artifacts.js';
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

// Keep locks outside the tree removed by clean. The workspace lock serializes
// task admission with clean, while independent tasks can still run in parallel.
export async function acquireWriteLock(stateRoot: string, key?: string) {
	const dir = path.join(path.dirname(path.dirname(stateRoot)), '.locks', path.basename(stateRoot));
	await mkdir(dir, { recursive: true });
	const release = await acquire(path.join(dir, 'workspace'));
	let exclusive = false;
	try {
		if (key) return await acquire(path.join(dir, hash(key)));
		for (const entry of await readdir(dir)) {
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
