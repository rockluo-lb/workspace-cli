import path from 'node:path';
import { hash, retainBytes } from '../portable/artifacts.js';

interface SkillFile {
	reference: string;
	bytes: Buffer;
}

export async function retainSkillBundle(directory: string, skill: SkillFile, references: SkillFile[]) {
	const files = [skill, ...references].map((file) => ({ ...file, contentHash: hash(file.bytes) }));
	const revision = hash(JSON.stringify(files.map(({ reference, contentHash }) => [reference, contentHash])));
	const retain = async ({ reference, bytes, contentHash }: (typeof files)[number]) => {
		const snapshotPath = path.join(directory, revision, reference);
		await retainBytes(bytes, snapshotPath);
		return { reference, snapshotPath, contentHash };
	};
	const [entry, ...attachments] = await Promise.all(files.map(retain));
	return { ...entry!, attachments };
}
