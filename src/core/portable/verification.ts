import fs from 'fs-extra';
import path from 'node:path';
import { isTestCommand, prepareCommands } from '../execution/test-scope.js';
import { AppError } from '../shared/errors.js';
import type { ProgressState, WorkflowOrchestratorDeps } from '../shared/types.js';

export function matchesCommands(required: string[], actual: string[] | { command: string }[]) {
	return (
		required.length === actual.length &&
		required.every((command, index) => {
			const item = actual[index];
			return command === (typeof item === 'string' ? item : item?.command);
		})
	);
}

export async function verificationCommands(
	deps: WorkflowOrchestratorDeps,
	jiraKey: string,
	progress: ProgressState
): Promise<string[]> {
	const files = await deps.gitService.listChangedFiles(`${progress.portable!.baseSha}..HEAD`);
	const commands = [...deps.config.verify.taskCommands];
	const packageFile = path.join(deps.rootDir, 'package.json');
	if (await fs.pathExists(packageFile)) {
		const pkg = (await fs.readJson(packageFile)) as { scripts?: Record<string, string> };
		const manager = (await deps.taskStore.loadRepoContext(jiraKey))?.packageManager ?? 'pnpm';
		for (const name of ['lint', 'typecheck', 'test']) {
			const present =
				name === 'test'
					? commands.some(isTestCommand)
					: commands.some((command) => new RegExp(`^(pnpm|npm|yarn) (run )?${name}$`).test(command.trim()));
			if (pkg.scripts?.[name] && !present) commands.push(`${manager} run ${name}`);
		}
	}
	// Test commands run only the added or modified test files of the branch.
	const expanded = [...new Set(await prepareCommands(deps.rootDir, commands, files))];
	if (expanded.length === 0)
		throw new AppError('VERIFY_FAILED', 'Portable verification requires at least one command');
	return expanded;
}
