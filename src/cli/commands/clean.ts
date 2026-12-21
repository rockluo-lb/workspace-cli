import type { Command } from 'commander';
import fs from 'fs-extra';
import { resolveStateBaseDir, resolveWorkspaceStateDir } from '../../core/shared/state-paths.js';
import { acquireWriteLock } from '../../core/state/write-lock.js';
import { printValue } from '../runtime.js';

export function registerCleanCommand(program: Command): void {
	program
		.command('clean')
		.description('Report or delete this workspace state directory; nothing outside it is touched')
		.option('--force', 'actually delete the files; without it clean only reports')
		.action(async (options: { force?: boolean }) => {
			const stateRoot = resolveWorkspaceStateDir(process.cwd());
			const exists = await fs.pathExists(stateRoot);
			if (!exists) {
				printValue('Clean Workspace', {
					stateBase: resolveStateBaseDir(),
					path: stateRoot,
					removed: false,
					summary: 'No workspace Vibe task state found.',
				});
				return;
			}

			if (!options.force) {
				const entries = await fs.readdir(stateRoot);
				printValue('Clean Workspace', {
					stateBase: resolveStateBaseDir(),
					path: stateRoot,
					removed: false,
					dryRun: true,
					contents: entries,
					summary: `Dry run. Re-run with --force to delete ${stateRoot}. Shared lessons in ${resolveStateBaseDir()} are kept.`,
				});
				return;
			}

			const release = await acquireWriteLock(stateRoot);
			try {
				await fs.remove(stateRoot);
			} finally {
				await release();
			}
			printValue('Clean Workspace', {
				stateBase: resolveStateBaseDir(),
				path: stateRoot,
				removed: true,
				summary: `Deleted ${stateRoot}. Shared lessons in ${resolveStateBaseDir()} are kept.`,
			});
		});
}
