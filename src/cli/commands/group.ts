import type { Command } from 'commander';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerGroupCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('group')
		.argument('<jiraKey>')
		.option('--join <id>', 'Put this repository’s task into the group for its ticket (created on first use)')
		.description(
			'Share decisions with the other repositories of the same ticket and show their state; --join adds this task'
		)
		.action(async (jiraKey: string, options: { join?: string }) => {
			const app = await getApp();
			const result = options.join
				? await app.orchestrator.joinGroup(jiraKey, options.join)
				: await app.orchestrator.syncGroup(jiraKey);
			printValue('Task Group', result);
		});
}
