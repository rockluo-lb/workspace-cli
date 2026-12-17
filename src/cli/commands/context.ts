import type { Command } from 'commander';
import type { AppContext } from '../runtime.js';
import { guideLead, printValue } from '../runtime.js';

export function registerContextCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('context')
		.argument('<jiraKey>')
		.option(
			'--add-material <path>',
			'Portable tasks: JSON with one { reference, content } or an array, added before the context is rebuilt'
		)
		.description('Build design and repository context for a task')
		.action(async (jiraKey: string, options: { addMaterial?: string }) => {
			const app = await getApp();
			const result = await app.orchestrator.buildContext(jiraKey, { materialsFile: options.addMaterial });
			printValue('Build Context', result);
			guideLead('advance', `vibe resume ${jiraKey}`);
		});
}
