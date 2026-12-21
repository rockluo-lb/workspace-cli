import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { skillDocument, skillName, type SkillChange } from '../../contracts/user-skills.js';
import { digest, privateEntry, resolveIdentity, statIfPresent } from './identity.js';
import { withMemoryLock } from './palace.js';
import {
	SkillConflict,
	linkDirectory,
	linkedContent,
	linkedDirectories,
	syncDirectory,
	unlinkDirectory,
} from './skill-links.js';

async function directoryFor(root: string) {
	const { store } = await resolveIdentity(root, true);
	if (!store) throw Error('Missing memory identity');
	const directory = path.join(store.home, 'skills');
	await privateEntry(directory, 'directory', true);
	return directory;
}

export async function listSkills(root: string) {
	const directory = await directoryFor(root);
	const names: string[] = [];
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		if (!entry.isDirectory() || !skillName.safeParse(entry.name).success) continue;
		const folder = path.join(directory, entry.name);
		if ((await privateEntry(folder, 'directory')) && (await privateEntry(path.join(folder, 'SKILL.md'), 'file')))
			names.push(entry.name);
	}
	return { directory, names: names.sort(), links: await linkedDirectories(directory) };
}

async function documentAt(directory: string, name: string) {
	const folder = path.join(directory, skillName.parse(name));
	const file = path.join(folder, 'SKILL.md');
	if (!(await privateEntry(folder, 'directory')) || !(await privateEntry(file, 'file'))) throw Error('Missing Skill');
	const stat = await statIfPresent(file);
	if (!stat || stat.size > 4 * 65536) throw Error('Invalid Skill size');
	const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(file));
	return skillDocument.parse({ name, content, revision: digest(JSON.stringify([directory, name, content])) });
}

export async function readSkill(root: string, name: string) {
	return documentAt(await directoryFor(root), name);
}

export { SkillConflict };
export async function readLinkedSkill(root: string, id: string, key: string) {
	return linkedContent(await directoryFor(root), id, key);
}

export async function changeSkill(root: string, input: SkillChange) {
	const directory = await directoryFor(root);
	await withMemoryLock(async () => {
		if (input.action === 'import') return linkDirectory(directory, input.source);
		if (input.action === 'sync') return syncDirectory(directory, input.id);
		if (input.action === 'unlink') return unlinkDirectory(directory, input.id, input.key);
		const folder = path.join(directory, skillName.parse(input.name));
		const file = path.join(folder, 'SKILL.md');
		if (input.action === 'create') {
			if (await statIfPresent(folder)) throw new SkillConflict('名称已存在，请换一个名称。');
			await mkdir(folder, { mode: 0o700 });
			try {
				await writeFile(file, input.content, { flag: 'wx', mode: 0o600 });
			} catch (error) {
				await rmdir(folder).catch(() => undefined);
				throw error;
			}
			return;
		}
		if ((await documentAt(directory, input.name)).revision !== input.revision)
			throw new SkillConflict('内容已变化，请重新打开后再操作。');
		if (input.action === 'delete') {
			await unlink(file);
			// Keep any additional files the user placed alongside SKILL.md.
			await rmdir(folder).catch((err) => {
				if (err.code !== 'ENOTEMPTY') throw err;
			});
			return;
		}
		const tmp = path.join(folder, '.' + randomUUID());
		await writeFile(tmp, input.content, { flag: 'wx', mode: 0o600 });
		try {
			await rename(tmp, file);
		} finally {
			await unlink(tmp).catch(() => undefined);
		}
	});
}
