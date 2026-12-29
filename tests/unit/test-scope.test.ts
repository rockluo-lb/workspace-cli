import fs from 'fs-extra';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveScopeFiles } from '../../src/core/execution/scope-files.js';
import { isTestCommand, prepareCommands, scopeTestCommands } from '../../src/core/execution/test-scope.js';
import { ShellVerifyService } from '../../src/core/git/verify-service.js';
import { createTempDir } from '../helpers/test-env.js';

async function repoWith(files: Record<string, string>, pkg: object) {
	const root = await createTempDir('vibe-test-scope-');
	await fs.writeJson(path.join(root, 'package.json'), pkg);
	for (const [file, content] of Object.entries(files)) await fs.outputFile(path.join(root, file), content);
	return root;
}

describe('test command scoping', () => {
	it('recognizes test commands', () => {
		expect(isTestCommand('pnpm exec vitest run')).toBe(true);
		expect(isTestCommand('pnpm exec vitest related --run {files}')).toBe(true);
		expect(isTestCommand('npx jest')).toBe(true);
		expect(isTestCommand('pnpm test')).toBe(true);
		expect(isTestCommand('npm run test')).toBe(true);
		expect(isTestCommand('pnpm lint:ts')).toBe(false);
		expect(isTestCommand('pnpm build')).toBe(false);
	});

	it('runs only the added or modified test files, in the place of the first test command', async () => {
		const root = await repoWith(
			{ 'src/a.test.ts': '', 'src/b.spec.tsx': '', 'src/a.ts': '' },
			{ scripts: { test: 'vitest' }, devDependencies: { vitest: '^5.0.0' } }
		);
		const commands = await scopeTestCommands(
			root,
			['pnpm lint:ts', 'pnpm exec vitest run', 'pnpm run test', 'pnpm build'],
			['src/a.ts', 'src/a.test.ts', 'src/b.spec.tsx', 'src/deleted.test.ts']
		);
		expect(commands).toEqual([
			'pnpm lint:ts',
			"pnpm exec vitest run 'src/a.test.ts' 'src/b.spec.tsx'",
			'pnpm build',
		]);
	});

	it('drops the test command when no test file changed', async () => {
		const root = await repoWith({ 'src/a.ts': '' }, { scripts: { test: 'jest' } });
		expect(await scopeTestCommands(root, ['pnpm test', 'pnpm build'], ['src/a.ts'])).toEqual(['pnpm build']);
	});

	it('scopes tests before expanding {files}', async () => {
		const root = await repoWith({ 'src/a.test.ts': '', 'src/a.ts': '' }, { devDependencies: { jest: '^30.0.0' } });
		expect(
			await prepareCommands(root, ['pnpm exec eslint {files}', 'pnpm test'], ['src/a.ts', 'src/a.test.ts'])
		).toEqual(["pnpm exec eslint 'src/a.ts' 'src/a.test.ts'", "pnpm exec jest 'src/a.test.ts'"]);
	});
});

describe('scope files', () => {
	it('expands globs, keeps plain paths and rejects paths outside the repository', async () => {
		const root = await repoWith({ 'src/feature/a.ts': '', 'src/feature/b/c.ts': '' }, {});
		const files = await resolveScopeFiles(root, ['./src/feature/**/*.ts', 'src/new-file.ts']);
		expect(files).toEqual(['src/feature/a.ts', 'src/feature/b/c.ts', 'src/new-file.ts']);
		await expect(resolveScopeFiles(root, ['src/missing/**'])).rejects.toThrow(/matched no files/);
		await expect(resolveScopeFiles(root, ['../outside.ts'])).rejects.toThrow(/inside the repository/);
	});
});

describe('verify service', () => {
	it('retries a timed-out command once and reports a second timeout', async () => {
		const root = await createTempDir('vibe-verify-');
		const counter = path.join(root, 'runs');
		const service = new ShellVerifyService(root, 300);
		const [result] = await service.run([`echo run >> ${JSON.stringify(counter)} && sleep 2`]);
		expect(result?.code).toBe(124);
		expect(result?.stderr).toMatch(/Timed out twice/);
		expect((await fs.readFile(counter, 'utf8')).trim().split('\n')).toHaveLength(2);
		const [ok] = await service.run(['node -e "process.exit(3)"']);
		expect(ok?.code).toBe(3);
	});
});

it('uses the branch diff for --changed while preserving explicit targets and bases', async () => {
	const root = await repoWith({ 'a.test.ts': '' }, { scripts: { test: 'vitest run' } });
	const explicit = ['pnpm test -- other.test.ts', 'vitest run --changed=main'];
	expect(await prepareCommands(root, ['pnpm test --changed', ...explicit], ['a.test.ts'])).toEqual([
		"pnpm exec vitest run 'a.test.ts'",
		...explicit,
	]);
	expect(await prepareCommands(root, ['  ', 'pnpm test --changed'], ['src/a.ts'])).toEqual([]);
});
it('does not count a zero-exit no-tests message as a successful test', async () => {
	const root = await createTempDir('empty-tests-');
	const [result] = await new ShellVerifyService(root).run([
		"echo 'No affected test files found, exiting with code 0' # vitest run",
	]);
	expect(result?.code).not.toBe(0);
});

it.each(['pnpm exec vitest related --run', 'npx jest --findRelatedTests'])(
	'limits %s to explicit changed inputs',
	async (runner) => {
		const root = await repoWith({ 'src/a b.ts': '', 'notes.md': '' }, {});
		const files = ['src/a b.ts', 'notes.md', 'removed.ts'];
		expect(await prepareCommands(root, ['pnpm test'], files)).toEqual([]);
		expect(await prepareCommands(root, [runner + ' {files}'], files)).toEqual([runner + " 'src/a b.ts'"]);
	}
);
