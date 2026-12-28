import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from './errors.js';

function sanitizeWorkspaceName(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 48);
}

export function preferredStateBaseDir(): string {
	return path.join(os.homedir(), '.vibe');
}

const requestBase = new AsyncLocalStorage<string>();

export function withStateBaseDir<T>(base: string | undefined, work: () => T): T {
	return base ? requestBase.run(base, work) : work();
}

export function resolveStateBaseDir(): string {
	const override = requestBase.getStore() ?? process.env.VIBE_STATE_ROOT;
	if (override) {
		return path.resolve(override);
	}
	return preferredStateBaseDir();
}

export interface StateBaseInit {
	/** The state root after this call, which is `~/.vibe` unless VIBE_STATE_ROOT replaced it. */
	baseDir: string;
	/** True only when this call created the directory; false when it already existed. */
	created: boolean;
	/**
	 * Workspace directories that were already under the root when it was checked,
	 * captured before this run creates its own, so a reused root can report what it kept.
	 */
	existingWorkspaces: string[];
}

/**
 * The state root belongs to the host agent, which creates and manages `~/.vibe`.
 * Initialization checks whether the directory already exists and creates it only
 * when it is missing, so an existing root keeps every task directory it holds.
 * Every command that needs state calls this before reading or writing it.
 */
export async function ensureStateBaseDir(baseDir = resolveStateBaseDir()): Promise<StateBaseInit> {
	let stats: fs.Stats | null = null;
	try {
		stats = await fs.promises.stat(baseDir);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code !== 'ENOENT') {
			throw new AppError(
				'STATE_ROOT_INVALID',
				`Cannot inspect the Vibe state root ${baseDir}: ${(error as Error).message}. Fix the path or set VIBE_STATE_ROOT to a writable directory.`,
				{ cause: error }
			);
		}
	}

	if (stats && !stats.isDirectory()) {
		throw new AppError(
			'STATE_ROOT_INVALID',
			`The Vibe state root ${baseDir} exists but is not a directory. Move it away or set VIBE_STATE_ROOT to a directory; Vibe will not replace it.`
		);
	}

	if (stats) {
		return { baseDir, created: false, existingWorkspaces: await listWorkspaceDirs(baseDir) };
	}

	try {
		await fs.promises.mkdir(baseDir, { recursive: true });
	} catch (error) {
		throw new AppError(
			'STATE_ROOT_INVALID',
			`Cannot create the Vibe state root ${baseDir}: ${(error as Error).message}. Set VIBE_STATE_ROOT to a writable directory.`,
			{ cause: error }
		);
	}

	return { baseDir, created: true, existingWorkspaces: [] };
}

/** Names of the per-repository state directories already under the root, sorted. */
export async function listWorkspaceDirs(baseDir = resolveStateBaseDir()): Promise<string[]> {
	const workspacesDir = path.join(baseDir, 'workspaces');
	try {
		const entries = await fs.promises.readdir(workspacesDir, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return [];
		}
		throw error;
	}
}

export function workspaceId(rootDir: string): string {
	return createHash('sha1').update(path.resolve(rootDir)).digest('hex').slice(0, 12);
}

export function resolveWorkspaceStateDir(rootDir: string, baseDir = resolveStateBaseDir()): string {
	const resolvedRootDir = path.resolve(rootDir);
	const workspaceName = sanitizeWorkspaceName(path.basename(resolvedRootDir)) || 'workspace';
	const workspaceHash = workspaceId(resolvedRootDir);
	return path.join(baseDir, 'workspaces', `${workspaceName}-${workspaceHash}`);
}
