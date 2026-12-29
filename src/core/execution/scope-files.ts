import { statSync } from 'node:fs';
import { glob } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../shared/errors.js';

const GLOB_CHARS = /[*?[\]{}]/;

export function coversScopedFile(patterns: string[], file: string) {
	if (
		path.isAbsolute(file) ||
		/^[a-z]:/i.test(file) ||
		file.includes('\\') ||
		file.split('/').some((part) => ['', '.', '..', '.git'].includes(part)) ||
		GLOB_CHARS.test(file)
	)
		return false;
	return patterns.some((pattern) =>
		pattern.endsWith('/') ? file.startsWith(pattern) : pattern === file || path.posix.matchesGlob(file, pattern)
	);
}

function normalize(file: string): string {
	const relative = file.replace(/\\/g, '/').replace(/^\.\//, '');
	if (relative.startsWith('/') || /^[A-Za-z]:\//.test(relative) || relative.split('/').includes('..')) {
		throw new AppError('DIFF_OUT_OF_SCOPE', `Scope file must stay inside the repository: ${file}`);
	}
	return relative;
}

// Existing plans can include directories returned by recursive globs.
export function isScopeDirectory(rootDir: string, file: string): boolean {
	return file.endsWith('/') || !!statSync(path.join(rootDir, file), { throwIfNoEntry: false })?.isDirectory();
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
			if (!isScopeDirectory(rootDir, pattern)) files.add(pattern);
			continue;
		}
		let matched = 0;
		for await (const file of glob(pattern, {
			cwd: rootDir,
			withFileTypes: true,
			exclude: (entry) => ['node_modules', '.git'].includes(entry.name),
		})) {
			if (!file.isFile()) continue;
			files.add(normalize(path.relative(rootDir, path.join(file.parentPath, file.name))));
			matched += 1;
		}
		if (matched === 0) throw new AppError('DIFF_OUT_OF_SCOPE', `Scope pattern matched no files: ${entry}`);
	}
	if (entries.length && !files.size)
		throw new AppError(
			'DIFF_OUT_OF_SCOPE',
			'Scope requires files. Use a pattern such as src/feature/** for a directory.'
		);
	return [...files].sort();
}
