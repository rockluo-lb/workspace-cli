import { glob } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../shared/errors.js';

const GLOB_CHARS = /[*?[\]{}]/;

function normalize(file: string): string {
	const relative = file.replace(/\\/g, '/').replace(/^\.\//, '');
	if (relative.startsWith('/') || /^[A-Za-z]:\//.test(relative) || relative.split('/').includes('..')) {
		throw new AppError('DIFF_OUT_OF_SCOPE', `Scope file must stay inside the repository: ${file}`);
	}
	return relative;
}

/**
 * Normalizes scope entries to repository-relative paths and expands glob patterns
 * (`src/feature/**`) against existing files. Plain paths may name files that do not exist yet.
 */
export async function resolveScopeFiles(rootDir: string, entries: string[]): Promise<string[]> {
	const files = new Set<string>();
	for (const entry of entries.map((item) => item.trim()).filter(Boolean)) {
		const pattern = normalize(entry);
		if (!GLOB_CHARS.test(pattern)) {
			files.add(pattern);
			continue;
		}
		let matched = 0;
		for await (const file of glob(pattern, {
			cwd: rootDir,
			exclude: (name) => ['node_modules', '.git'].includes(path.basename(String(name))),
		})) {
			files.add(normalize(String(file)));
			matched += 1;
		}
		if (matched === 0) throw new AppError('DIFF_OUT_OF_SCOPE', `Scope pattern matched no files: ${entry}`);
	}
	return [...files].sort();
}
