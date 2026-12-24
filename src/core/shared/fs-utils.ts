import fs from 'fs-extra';
import path from 'node:path';

export async function writeJsonAtomic(filePath: string, value: unknown, spaces = 2): Promise<void> {
	await fs.ensureDir(path.dirname(filePath));
	const tempPath = `${filePath}.tmp`;
	await fs.writeJson(tempPath, value, { spaces });
	await fs.rename(tempPath, filePath);
}

export async function writeTextAtomic(filePath: string, content: string): Promise<void> {
	await fs.ensureDir(path.dirname(filePath));
	const tempPath = `${filePath}.tmp`;
	await fs.writeFile(tempPath, content, 'utf8');
	await fs.move(tempPath, filePath, { overwrite: true });
}
