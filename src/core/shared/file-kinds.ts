export const TEST_FILE_PATTERN = /(\.(test|spec)\.(ts|tsx|js|jsx)$|(^|\/)(tests?|__tests__)\/)/i;
export const DOC_FILE_PATTERN = /(\.(md|mdx|mdc)$|(^|\/)(docs?|specs?)\/)/i;

export function normalizePath(file: string): string {
	return file.replace(/\\/g, '/');
}

export function isCodeFile(file: string): boolean {
	const normalized = normalizePath(file);
	return !TEST_FILE_PATTERN.test(normalized) && !DOC_FILE_PATTERN.test(normalized);
}
