import path from 'node:path';
import { isCodeFile, normalizePath } from '../shared/file-kinds.js';
import type { DiffGuard, DiffGuardResult, PlanStep } from '../shared/types.js';

const SENSITIVE_FILES = [
	/lock\.yaml$/,
	/package-lock\.json$/,
	/\.git\//,
	/^\.github\//,
	/^tsconfig\.json$/,
	/^pnpm-workspace\.yaml$/,
];

function isWithinScope(expected: string, actual: string): boolean {
	const expectedDir = path.posix.dirname(normalizePath(expected));
	const actualPath = normalizePath(actual);
	return actualPath.startsWith(expectedDir + '/') || actualPath === expectedDir;
}

function inScope(scope: string[], file: string): boolean {
	return scope.includes(file) || scope.some((candidate) => isWithinScope(candidate, file));
}

export class DefaultDiffGuard implements DiffGuard {
	validate(step: PlanStep, changedFiles: string[], taskFiles: string[] = []): DiffGuardResult {
		const normalizedFiles = changedFiles.map(normalizePath);
		const warnings: string[] = [];
		const errors: string[] = [];
		const outOfScope: string[] = [];
		const expected = step.expectedFiles.map(normalizePath);
		const taskScope = taskFiles.map(normalizePath);

		for (const file of normalizedFiles) {
			if (SENSITIVE_FILES.some((pattern) => pattern.test(file))) {
				errors.push(`Sensitive or global file changed: ${file}`);
				continue;
			}

			if (expected.length === 0) {
				warnings.push(`No expected files defined for step ${step.id}; file changed: ${file}`);
				continue;
			}

			if (inScope(expected, file)) {
				if (!expected.includes(file)) {
					warnings.push(`File is within scope directory but not in expected files: ${file}`);
				}
				continue;
			}

			if (inScope(taskScope, file)) {
				warnings.push(`File belongs to another step's scope but changed in step ${step.id}: ${file}`);
				continue;
			}

			outOfScope.push(file);
			errors.push(`File out of scope for step ${step.id}: ${file}`);
		}

		const codeFiles = normalizedFiles.filter(isCodeFile);
		const expectedCodeFiles = expected.filter(isCodeFile);
		// A size signal, not a scope violation: out-of-scope files are already errors above.
		if (codeFiles.length > Math.max(expectedCodeFiles.length + 2, 6)) {
			warnings.push(
				`Too many code files changed for step ${step.id}: ${codeFiles.length} (expected ${expectedCodeFiles.length}; tests and docs are not counted)`
			);
		}

		return {
			ok: errors.length === 0,
			warnings,
			errors,
			outOfScope,
		};
	}
}
