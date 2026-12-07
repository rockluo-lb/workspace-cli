import fs from 'fs-extra';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findMissingScripts } from '../../src/core/repo/package-scripts.js';
import { createTempDir } from '../helpers/test-env.js';

describe('findMissingScripts', () => {
	it('reports package scripts that do not exist and accepts scripts, binaries, and other commands', async () => {
		const rootDir = await createTempDir('vibe-scripts-');
		await fs.writeJson(path.join(rootDir, 'package.json'), { scripts: { 'lint:ts': 'tsc', test: 'vitest' } });
		await fs.ensureDir(path.join(rootDir, 'node_modules', '.bin'));
		await fs.writeFile(path.join(rootDir, 'node_modules', '.bin', 'eslint'), '', 'utf8');

		const missing = await findMissingScripts(rootDir, [
			'pnpm lint:ts',
			'pnpm run test',
			'pnpm exec eslint {files}',
			'yarn eslint {files}',
			'node scripts/check.mjs',
			'pnpm specs:check --reconcile',
			'npm run lint:js',
		]);

		expect(missing).toEqual(['pnpm specs:check --reconcile', 'npm run lint:js']);
	});

	it('skips the check when the repo has no package.json', async () => {
		const rootDir = await createTempDir('vibe-scripts-none-');
		await expect(findMissingScripts(rootDir, ['pnpm lint'])).resolves.toEqual([]);
	});
});
