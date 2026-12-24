import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export async function writeJsonAtomic(filePath: string, value: unknown, spaces = 2): Promise<void> {
	await writeTextAtomic(filePath, JSON.stringify(value, null, spaces) + '\n');
}

export async function writeTextAtomic(filePath: string, content: string): Promise<void> {
	await fs.ensureDir(path.dirname(filePath));
	const tempPath = filePath + '.' + randomUUID() + '.tmp';
	try {
		await fs.writeFile(tempPath, content, { flag: 'wx' });
		await fs.rename(tempPath, filePath);
	} catch (error) {
		await fs.rm(tempPath, { force: true });
		throw error;
	}
}
