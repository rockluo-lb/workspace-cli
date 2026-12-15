import type { Command } from 'commander';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerLearnCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('retro')
		.argument('<jiraKey>')
		.description('Summarize rework, blockers and recurring findings without changing memory')
		.action(async (jiraKey: string) => {
			const app = await getApp();
			printValue('Retrospective', await app.orchestrator.retroTask(jiraKey));
		});
	program
		.command('learn')
		.argument('<jiraKey>')
		.option('--no-retro', 'Keep the existing retrospective report untouched')
		.description('After verification, write a local retrospective and suggest lessons for approval')
		.action(async (jiraKey: string, options: { retro: boolean }) => {
			const app = await getApp();
			const result = await app.orchestrator.learnTask(jiraKey, { retro: options.retro });
			printValue('Learn', result);
		});
}
