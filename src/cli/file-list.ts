import fs from 'fs-extra';

export function collect(value: string, previous: string[]): string[] {
	return [...previous, value];
}

/** Reads one path or glob per line, so long scopes do not depend on shell argument limits. */
export async function readFileList(file: string | undefined): Promise<string[]> {
	if (!file) return [];
	return (await fs.readFile(file, 'utf8'))
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0 && !line.startsWith('#'));
}

export const STEP_TYPES = ['feat', 'refactor', 'fix', 'style'] as const;
