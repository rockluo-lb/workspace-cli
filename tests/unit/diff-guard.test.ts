import { describe, expect, it } from 'vitest';
import { DefaultDiffGuard } from '../../src/core/execution/diff-guard.js';

describe('diff guard', () => {
	it('allows expected files and blocks unrelated files', () => {
		const guard = new DefaultDiffGuard();
		const step = {
			id: 1,
			title: 'Wire state',
			description: 'Wire state',
			expectedFiles: ['src/feature/form.ts'],
			verifyCommands: ['pnpm lint'],
			commitMessage: 'feat(CRMCN-1): wire state',
			status: 'pending' as const,
		};

		expect(guard.validate(step, ['src/feature/form.ts']).ok).toBe(true);
		expect(guard.validate(step, ['src/other/file.ts']).ok).toBe(false);
	});

	it('warns on files from another step, lists files outside the plan, and only counts code files', () => {
		const guard = new DefaultDiffGuard();
		const step = {
			id: 2,
			title: 'Form',
			description: 'Form',
			expectedFiles: ['src/feature/form/form.tsx'],
			verifyCommands: [],
			commitMessage: 'feat(CRMCN-1): form',
			status: 'verified' as const,
		};
		const taskFiles = ['src/feature/types.ts'];

		const crossStep = guard.validate(step, ['src/feature/form/form.tsx', 'src/feature/types.ts'], taskFiles);
		expect(crossStep.ok).toBe(true);
		expect(crossStep.warnings.some((warning) => warning.includes("another step's scope"))).toBe(true);

		const outside = guard.validate(step, ['src/other/a.ts'], taskFiles);
		expect(outside.ok).toBe(false);
		expect(outside.outOfScope).toEqual(['src/other/a.ts']);

		const manyTests = Array.from({ length: 10 }, (_, index) => `src/feature/form/case-${index}.test.tsx`);
		expect(guard.validate(step, ['src/feature/form/form.tsx', ...manyTests], taskFiles).ok).toBe(true);

		const manyCode = Array.from({ length: 10 }, (_, index) => `src/feature/form/part-${index}.tsx`);
		const large = guard.validate(step, manyCode, taskFiles);
		expect(large.ok).toBe(true);
		expect(large.warnings.some((warning) => warning.startsWith('Too many code files'))).toBe(true);
	});

	it('allows files in the same directory as expected files (directory-level scope)', () => {
		const guard = new DefaultDiffGuard();
		const step = {
			id: 1,
			title: 'Refactor details',
			description: 'Split details.tsx into folder',
			expectedFiles: ['src/view/details.tsx'],
			verifyCommands: ['pnpm lint'],
			commitMessage: 'feat(CRMCN-1): refactor details',
			status: 'pending' as const,
		};

		// Files in the same directory should be allowed
		expect(guard.validate(step, ['src/view/details/index.tsx']).ok).toBe(true);
		expect(guard.validate(step, ['src/view/details/filter.tsx']).ok).toBe(true);
		expect(guard.validate(step, ['src/view/details/table.tsx']).ok).toBe(true);
		expect(guard.validate(step, ['src/view/details.tsx', 'src/view/details/index.tsx']).ok).toBe(true);

		// Files in a completely different directory should be blocked
		expect(guard.validate(step, ['src/other/file.ts']).ok).toBe(false);
	});
});
