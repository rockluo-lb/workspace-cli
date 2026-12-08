import fs from 'fs-extra';
import path from 'node:path';
import { z } from 'zod';
import { roleSchema } from '../contracts/brief-schema.js';
import { hash, retainBytes } from '../portable/artifacts.js';
import type { PortableDefinitions, StartTaskOptions } from '../shared/types.js';

const profileName = 'vibe.skills.json';
const filePath = z
	.string()
	.min(1)
	.refine(
		(value) => value === value.trim() && !value.startsWith('/') && !/[\\:]/.test(value) && !value.includes('\0'),
		'Use a relative path with forward slashes'
	);
const profileSchema = z.strictObject({
	skills: z.array(
		z.strictObject({
			path: filePath,
			roles: z
				.array(roleSchema)
				.min(1)
				.refine((roles) => new Set(roles).size === roles.length, 'Duplicate role'),
			references: z.array(filePath).default([]),
		})
	),
});

function relativeToProject(root: string, file: string) {
	const relative = path.relative(root, file);
	if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
		throw new Error(`Project skill path escapes the target repository: ${file}`);
	return relative.split(path.sep).join('/');
}

async function projectFile(root: string, file: string) {
	const reference = relativeToProject(root, file);
	const resolved = await fs.realpath(file);
	relativeToProject(root, resolved);
	if (!(await fs.stat(resolved)).isFile()) throw new Error(`Project skill path must be a file: ${reference}`);
	return { reference, resolved };
}

async function snapshotFile(file: Awaited<ReturnType<typeof projectFile>>) {
	const bytes = await fs.readFile(file.resolved);
	return { ...file, bytes, contentHash: hash(bytes) };
}

export async function snapshotProjectSkills(
	rootDir: string,
	history: string,
	options?: StartTaskOptions
): Promise<{ manifest?: PortableDefinitions['manifests'][number]; skills: PortableDefinitions['skills'] }> {
	const root = await fs.realpath(rootDir);
	const profilePath = path.join(root, profileName);
	try {
		await fs.lstat(profilePath);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { skills: [] };
		throw error;
	}
	const profile = await snapshotFile(await projectFile(root, profilePath));
	const { skills: entries } = profileSchema.parse(JSON.parse(profile.bytes.toString('utf8')));
	const external = new Set(
		await Promise.all(
			[...new Set([...(options?.skillFiles ?? []), ...(options?.verifySkillFiles ?? [])])].map((file) => {
				if (!path.isAbsolute(file)) throw new Error('Portable skill files must use absolute paths');
				return fs.realpath(file);
			})
		)
	);
	const selected = new Map<string, (typeof entries)[number]['roles']>();
	const bundles = [];
	for (const entry of entries) {
		const skill = await projectFile(root, path.resolve(root, entry.path));
		if (selected.has(skill.resolved)) throw new Error(`Duplicate project skill: ${skill.reference}`);
		selected.set(skill.resolved, entry.roles);
		const references = await Promise.all(
			entry.references.map((file) => projectFile(root, path.resolve(root, path.dirname(skill.reference), file)))
		);
		const files = [skill, ...references];
		if (new Set(files.map(({ resolved }) => resolved)).size !== files.length)
			throw new Error(`Duplicate reference in project skill: ${skill.reference}`);
		for (const file of files) {
			if (external.has(file.resolved))
				throw new Error(`Project skill file also selected by a CLI flag: ${file.reference}`);
		}
		bundles.push({ skill, references, roles: entry.roles });
	}
	const manifest = {
		reference: profile.reference,
		snapshotPath: path.join(history, 'sources', `${profile.contentHash}.json`),
		contentHash: profile.contentHash,
	};
	await retainBytes(profile.bytes, manifest.snapshotPath);
	const skills: PortableDefinitions['skills'] = [];
	for (const { skill, references, roles } of bundles) {
		for (const reference of references) {
			const skillRoles = selected.get(reference.resolved);
			if (skillRoles && roles.some((role) => !skillRoles.includes(role)))
				throw new Error(`Project skill reference exceeds its declared roles: ${reference.reference}`);
		}
		const snapshots = await Promise.all([skill, ...references].map(snapshotFile));
		const identity = hash(JSON.stringify(snapshots.map(({ reference, contentHash }) => [reference, contentHash])));
		const destination = path.join(history, 'project-skills', identity);
		const retained = await Promise.all(
			snapshots.map(async ({ reference, contentHash, bytes }) => {
				const snapshotPath = path.join(destination, reference);
				await retainBytes(bytes, snapshotPath);
				return { reference, snapshotPath, contentHash };
			})
		);
		const [pinned, ...attachments] = retained;
		skills.push({ ...pinned!, roles, attachments });
	}
	return { manifest, skills };
}
