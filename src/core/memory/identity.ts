import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import path from 'node:path';
import { resolveStateBaseDir, workspaceId } from '../shared/state-paths.js';

export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export type Principal = { provider: string; subject: string };
// Resolve existing parents as well, so a symlink cannot redirect a new state root into the workspace.
async function canonicalPath(file: string): Promise<string> {
	if (await statIfPresent(file)) return realpath(file);
	return path.join(await canonicalPath(path.dirname(file)), path.basename(file));
}
export async function projectIdentity(root: string) {
	const dir = await realpath(root);
	const base = await canonicalPath(resolveStateBaseDir());
	if (base === dir || base.startsWith(dir + path.sep))
		throw Error('Store memory outside the working directory. Choose a private local VIBE_STATE_ROOT.');
	return { projectId: digest('local:' + dir), source: 'local' as const, workspace: workspaceId(root) };
}

export async function statIfPresent(file: string) {
	try {
		return await lstat(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
		throw error;
	}
}
export async function privateEntry(file: string, kind: 'file' | 'directory', create = false) {
	if (create && kind === 'directory')
		await mkdir(file, { mode: 0o700 }).catch((error) => {
			if (error.code !== 'EEXIST') throw error;
		});
	const stat = await statIfPresent(file);
	if (!stat) return false;
	if (
		(kind === 'directory' ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) ||
		stat.uid !== process.getuid?.() ||
		stat.mode & 0o077
	)
		throw Error('Memory storage must be private to the current account (0700 directories, 0600 files).');
	return true;
}

// A host can supply an authenticated principal through this API. Only the local account is used by the CLI.
export async function resolveIdentity(root: string, create = false, principal?: Principal) {
	const project = await projectIdentity(root);
	const base = resolveStateBaseDir();
	if (create) await mkdir(base, { recursive: true, mode: 0o700 });
	const parent = await statIfPresent(base);
	if (parent && (!parent.isDirectory() || parent.uid !== process.getuid?.() || parent.mode & 0o022))
		throw Error('Unsafe shared state root. Use a private VIBE_STATE_ROOT.');
	const palace = path.join(base, 'memory-palace');
	if (!(await privateEntry(palace, 'directory', create))) return { ...project, store: null };
	let userId: string;
	if (principal) {
		if (!principal.provider.trim() || !principal.subject.trim()) throw Error('Unverified memory principal.');
		userId = digest(JSON.stringify(['host', principal.provider, principal.subject]));
	} else {
		const account = userInfo();
		const file = path.join(palace, 'local-' + digest(JSON.stringify([account.uid, account.homedir])));
		if (!(await privateEntry(file, 'file'))) {
			if (!create) return { ...project, store: null };
			await writeFile(file, randomUUID(), { flag: 'wx', mode: 0o600 });
		}
		const id = await readFile(file, 'utf8');
		if (!/^[0-9a-f-]{36}$/.test(id)) throw Error('Invalid local memory identity.');
		userId = digest('local:' + id);
	}
	const users = path.join(palace, 'users');
	const home = path.join(users, userId);
	if (!(await privateEntry(users, 'directory', create)) || !(await privateEntry(home, 'directory', create)))
		return { ...project, store: null };
	const projects = path.join(home, 'projects');
	await privateEntry(projects, 'directory', create);
	return {
		...project,
		store: {
			root: await realpath(root),
			userId,
			home,
			userDb: path.join(home, 'user.db'),
			projectDb: path.join(projects, project.projectId + '.db'),
			binding: path.join(home, project.workspace + '.json'),
		},
	};
}
export type Identity = Awaited<ReturnType<typeof resolveIdentity>>;

export type MemoryTarget = string | { privateRoot: string };
