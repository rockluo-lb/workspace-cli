import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import type { DecisionRequest } from '../approval/decision.js';
import { hash } from '../portable/artifacts.js';
import { AppError } from '../shared/errors.js';
import { writeJsonAtomic } from '../shared/fs-utils.js';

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

export function lockDir(root: string) {
	return path.join(path.dirname(path.dirname(root)), '.locks', path.basename(root));
}

function controlFile(root: string, key: string) {
	return lockDir(root) + '.' + hash(key) + '.host';
}

export async function hasHostControl(root: string, key: string) {
	return !!(await ownerOf(controlFile(root, key), false));
}

async function ownerOf(file: string, cleanup = true) {
	const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (text === undefined) return;
	const { pid, owner } = JSON.parse(text);
	if (!Number.isSafeInteger(pid) || pid < 1 || typeof owner !== 'string') throw new WorkspaceBusy();
	try {
		process.kill(pid, 0);
	} catch (error) {
		// Sandboxed CLI processes may not signal their owner. Keep the lease and require its token.
		if ((error as NodeJS.ErrnoException).code === 'EPERM') return owner as string;
		if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw new WorkspaceBusy();
		// Admission holds the workspace lock. A former child cannot write with a retired token.
		if (cleanup) await unlink(file);
		return;
	}
	return owner as string;
}

export async function claimHostControl(root: string, key: string) {
	const release = await acquireWriteLock(root, key);
	const token = randomUUID();
	const file = controlFile(root, key);
	const identity = { pid: process.pid, owner: hash(token) };
	try {
		await writeJsonAtomic(file, identity);
	} finally {
		await release();
	}
	return {
		token,
		// The controller issues a short-lived grant only after explicit user input.
		async authorize(read: () => Promise<DecisionRequest>) {
			const unlock = await acquireWriteLock(root, key, token);
			try {
				const request = await read();
				await writeJsonAtomic(file, { ...identity, request, expires: Date.now() + 90000 });
			} finally {
				await unlock();
			}
		},
		async revoke() {
			const unlock = await acquireWriteLock(root, key, token);
			try {
				await writeJsonAtomic(file, identity);
			} finally {
				await unlock();
			}
		},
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
		// Keep control records outside the directory writable by the hosted CLI.
		for (const entry of await readdir(path.dirname(dir))) {
			if (
				entry.startsWith(path.basename(dir) + '.') &&
				entry.endsWith('.host') &&
				(await ownerOf(path.join(path.dirname(dir), entry)))
			)
				throw new WorkspaceBusy();
		}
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

// The CLI holds the task lock until the receipt atomically records the request ID.
export async function requireHostApproval(
	root: string,
	key: string,
	token: string,
	fingerprint: string
): Promise<DecisionRequest> {
	const file = controlFile(root, key);
	const { owner, request, expires } = JSON.parse(await readFile(file, 'utf8'));
	if (
		owner !== hash(token) ||
		!Number.isFinite(expires) ||
		expires <= Date.now() ||
		request?.fingerprint !== fingerprint ||
		!request.requestId
	)
		throw new AppError(
			'PLAN_NOT_APPROVED',
			'A current explicit human confirmation is required for this hosted decision.'
		);
	return request;
}
