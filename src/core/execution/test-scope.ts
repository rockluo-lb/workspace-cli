import fs from 'fs-extra';
import path from 'node:path';
import { expandFilesPlaceholder, shellQuote } from './files-placeholder.js';

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/i;
const TEST_COMMAND = /(^|[\s/])(vitest|jest)(\s|$)|^(pnpm|npm|yarn)\s+(run\s+)?test(\s|$)/;

export function isTestFile(file: string): boolean {
	return TEST_FILE.test(file);
}

export function isTestCommand(command: string): boolean {
	return TEST_COMMAND.test(command.trim());
}

async function testRunner(rootDir: string): Promise<string> {
	const packageFile = path.join(rootDir, 'package.json');
	const pkg = (await fs.pathExists(packageFile))
		? ((await fs.readJson(packageFile)) as {
				scripts?: Record<string, string>;
				dependencies?: Record<string, string>;
				devDependencies?: Record<string, string>;
			})
		: {};
	const manager = (await fs.pathExists(path.join(rootDir, 'package-lock.json')))
		? 'npm'
		: (await fs.pathExists(path.join(rootDir, 'yarn.lock')))
			? 'yarn'
			: 'pnpm';
	const bin = { npm: 'npx', yarn: 'yarn', pnpm: 'pnpm exec' }[manager];
	const uses = (name: string) =>
		Boolean(pkg.devDependencies?.[name] ?? pkg.dependencies?.[name]) || (pkg.scripts?.test ?? '').includes(name);
	if (uses('vitest')) return `${bin} vitest run`;
	if (uses('jest')) return `${bin} jest`;
	return `${manager} run test --`;
}

// A standalone --changed sees an empty worktree after commit. Use Vibe's diff
// instead. Explicit targets, related commands and named bases keep their semantics.
function bareRunner(command: string) {
	return /^(?:(?:pnpm|npm|yarn) (?:run )?test|(?:(?:pnpm exec|npx|yarn) )?(?:vitest(?: run)?|jest))$/.test(
		command
			.trim()
			.replace(/\s+/g, ' ')
			.replace(/ (?:-- )?--changed$/, '')
	);
}

/**
 * Replaces every bare unit-test command with one run of the test files that were added or modified.
 * With no changed test files, the test command is dropped instead of running the whole suite.
 */
export async function scopeTestCommands(
	rootDir: string,
	commands: string[],
	changedFiles: string[]
): Promise<string[]> {
	const first = commands.findIndex(bareRunner);
	if (first === -1) return commands;
	const tests: string[] = [];
	for (const file of changedFiles) {
		if (isTestFile(file) && (await fs.pathExists(path.join(rootDir, file)))) tests.push(shellQuote(file));
	}
	const rest = commands.filter((command) => !bareRunner(command));
	if (tests.length === 0) return rest;
	return [...rest.slice(0, first), `${await testRunner(rootDir)} ${tests.join(' ')}`, ...rest.slice(first)];
}

/** Scopes test commands to changed test files, then expands `{files}` with the changed lintable files. */
export async function prepareCommands(rootDir: string, commands: string[], changedFiles: string[]): Promise<string[]> {
	const scoped = await scopeTestCommands(
		rootDir,
		commands.filter((command) => command.trim()),
		changedFiles
	);
	return expandFilesPlaceholder(rootDir, scoped, changedFiles);
}
