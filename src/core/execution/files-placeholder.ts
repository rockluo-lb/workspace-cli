import fs from 'fs-extra';
import path from 'node:path';

export const FILES_PLACEHOLDER = '{files}';
const LINTABLE_FILE_PATTERN = /\.(js|mjs|cjs|jsx|ts|tsx)$/i;

export function shellQuote(value: string): string {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function expandFilesPlaceholder(
	rootDir: string,
	commands: string[],
	changedFiles: string[]
): Promise<string[]> {
	if (!commands.some((command) => command.includes(FILES_PLACEHOLDER))) {
		return commands;
	}
	const lintable: string[] = [];
	for (const file of changedFiles) {
		if (LINTABLE_FILE_PATTERN.test(file) && (await fs.pathExists(path.join(rootDir, file)))) {
			lintable.push(shellQuote(file));
		}
	}
	return commands.flatMap((command) => {
		if (!command.includes(FILES_PLACEHOLDER)) {
			return [command];
		}
		return lintable.length > 0 ? [command.replaceAll(FILES_PLACEHOLDER, lintable.join(' '))] : [];
	});
}
