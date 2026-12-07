import type { Command } from 'commander';
import { collect, readFileList } from '../file-list.js';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerScopeCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('scope')
		.argument('<jiraKey>')
		.requiredOption('--step <number>', 'Step number', (value) => Number.parseInt(value, 10))
		.option('--file <path>', 'File or glob to include in the step scope', collect, [] as string[])
		.option('--files-from <path>', 'Text file listing one file or glob per line')
		.option('--from-diff', 'Add every file currently changed in the worktree')
		.option('--verify <command>', 'Replace the step check commands (repeat for several)', collect, [] as string[])
		.description('Add files to a step scope, or replace its check commands, before commit')
		.action(
			async (
				jiraKey: string,
				options: { step: number; file: string[]; filesFrom?: string; fromDiff?: boolean; verify: string[] }
			) => {
				const app = await getApp();
				const files = [...options.file, ...(await readFileList(options.filesFrom))];
				const result = await app.orchestrator.addStepScope(jiraKey, options.step, files, options.verify, {
					fromDiff: options.fromDiff,
				});
				printValue('Update Scope', result);
			}
		);
}
