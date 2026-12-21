import {
	mkdtemp,
	readdir,
	readFile,
	readlink,
	realpath,
	rename,
	rmdir,
	stat,
	symlink,
	unlink,
	writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { LinkedDirectory } from '../../contracts/user-skills.js';
import { digest, privateEntry, statIfPresent } from './identity.js';

export class SkillConflict extends Error {}

async function importFolder(directory: string, create = false) {
	const folder = path.join(directory, '.imports');
	return (await privateEntry(folder, 'directory', create)) ? folder : undefined;
}

function overlaps(a: string, b: string) {
	const relative = path.relative(a, b);
	return !relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

export async function linkDirectory(directory: string, input: string) {
	const source = input.startsWith('~/') ? path.join(homedir(), input.slice(2)) : input;
	if (!path.isAbsolute(source)) throw new SkillConflict('请填写绝对路径或以 ~/ 开头的路径。');
	const target = await realpath(source).catch(() => undefined);
	if (!target || !(await stat(target)).isDirectory()) throw new SkillConflict('目录不存在或无法访问。');
	const home = await realpath(path.dirname(directory));
	if (overlaps(home, target) || overlaps(target, home))
		throw new SkillConflict('请选择用户记忆库以外的 Skill 目录。');
	const folder = await importFolder(directory, true);
	if (!folder) throw Error('Missing import folder');
	const link = path.join(folder, digest(target));
	if (await statIfPresent(link)) throw new SkillConflict('该目录已导入。');
	await rebuild(link, target);
}

const groupId = /^[a-f0-9]{64}$/;
async function groupAt(folder: string, id: string) {
	if (!groupId.test(id)) throw Error('Invalid import');
	const link = path.join(folder, id);
	const legacy = (await statIfPresent(link))?.isSymbolicLink() ?? false;
	const marker = path.join(link, '.source');
	if (!legacy && (!(await privateEntry(link, 'directory')) || !(await privateEntry(marker, 'file'))))
		throw new SkillConflict('目录链接已移除，请刷新列表。');
	const source = legacy ? await readlink(link) : await readFile(marker, 'utf8');
	if (digest(source) !== id) throw new SkillConflict('链接已变化，请刷新列表。');
	return { link, source, legacy };
}

// Only remove managed links. Never traverse a symlink or recursively remove a directory.
async function removeGroup(group: string) {
	if ((await statIfPresent(group))?.isSymbolicLink()) return unlink(group);
	for (const entry of await readdir(group, { withFileTypes: true })) {
		if (entry.isSymbolicLink() || entry.name === '.source') await unlink(path.join(group, entry.name));
	}
	await rmdir(group);
}

async function discover(source: string) {
	const entries = await readdir(source, { withFileTypes: true }).catch(() => {
		throw new SkillConflict('源目录不可用，已保留原链接。');
	});
	if (entries.some((e) => e.name === 'SKILL.md' && e.isFile())) return ['SKILL.md'];
	const names: string[] = [];
	for (const entry of entries) {
		if (entry.name.startsWith('.') || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
		const target = path.join(source, entry.name);
		if (entry.isSymbolicLink() && !(await stat(target).catch(() => undefined))?.isDirectory()) continue;
		if ((await statIfPresent(path.join(target, 'SKILL.md')))?.isFile()) names.push(entry.name);
	}
	return names;
}

async function rebuild(link: string, source: string) {
	const names = await discover(source);
	const temp = await mkdtemp(link + '.tmp-');
	const previous = temp + '.old';
	const exists = await statIfPresent(link);
	try {
		await writeFile(path.join(temp, '.source'), source, { mode: 0o600, flag: 'wx' });
		for (const name of names) {
			await symlink(path.join(source, name), path.join(temp, name), name === 'SKILL.md' ? 'file' : 'dir');
		}
		if (exists) await rename(link, previous);
		try {
			await rename(temp, link);
		} catch (error) {
			if (exists) await rename(previous, link);
			throw error;
		}
	} catch (error) {
		await removeGroup(temp);
		throw error;
	}
	if (exists) await removeGroup(previous);
}

async function findGroup(directory: string, id: string) {
	const folder = await importFolder(directory);
	if (!folder) throw new SkillConflict('目录链接已移除。');
	return groupAt(folder, id);
}

export async function syncDirectory(directory: string, id: string) {
	const { link, source } = await findGroup(directory, id);
	await rebuild(link, source);
}

export async function unlinkDirectory(directory: string, id: string, key?: string) {
	const { link, legacy } = await findGroup(directory, id);
	if (key === undefined) return removeGroup(link);
	if (legacy) throw new SkillConflict('请先手动同步旧版目录。');
	const item = (await readdir(link, { withFileTypes: true })).find(
		(e) => e.isSymbolicLink() && digest(e.name) === key
	);
	if (!item) throw new SkillConflict('该 Skill 已解除链接，请刷新列表。');
	await unlink(path.join(link, item.name));
}

async function inspectLink(folder: string, id: string): Promise<LinkedDirectory> {
	const { link, source, legacy } = await groupAt(folder, id);
	const items: LinkedDirectory['items'] = [];
	if (!legacy) {
		const entries = await readdir(link, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isSymbolicLink()) continue;
			const single = entry.name === 'SKILL.md';
			const file = single ? path.join(link, entry.name) : path.join(link, entry.name, 'SKILL.md');
			items.push({ key: digest(entry.name), name: single ? path.basename(source) : entry.name, file });
		}
	}
	return { id, source, legacy, items };
}
export async function linkedDirectories(directory: string) {
	const folder = await importFolder(directory);
	if (!folder) return [];
	const entries = await readdir(folder, { withFileTypes: true });
	return Promise.all(entries.filter((e) => groupId.test(e.name)).map((e) => inspectLink(folder, e.name)));
}
export async function linkedContent(directory: string, id: string, key: string) {
	const folder = await importFolder(directory);
	if (!folder) throw Error('Missing import folder');
	const item = (await inspectLink(folder, id)).items.find((i) => i.key === key);
	if (!item) throw Error('Missing linked skill');
	const info = await stat(item.file);
	if (!info.isFile() || info.size > 1024 * 1024) throw Error('Invalid document');
	return readFile(item.file, 'utf8');
}
