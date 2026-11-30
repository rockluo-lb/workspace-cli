import type { Command } from 'commander';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

function collect(value: string, previous: string[]): string[] {
	return [...previous, value];
}

export function registerScopeCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('scope')
		.argument('<jiraKey>')
		.requiredOption('--step <number>', 'Step number', (value) => Number.parseInt(value, 10))
		.option('--file <path>', 'Relative file to include in the step scope', collect, [] as string[])
		.option('--verify <command>', 'Replace the step check commands (repeat for several)', collect, [] as string[])
		.description('Add files to a step scope, or replace its check commands, before commit')
		.action(async (jiraKey: string, options: { step: number; file: string[]; verify: string[] }) => {
			const app = await getApp();
			const result = await app.orchestrator.addStepScope(jiraKey, options.step, options.file, options.verify);
			printValue('Update Scope', result);
		});
}
