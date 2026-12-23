import type { Command } from 'commander';
import type { AppContext } from '../runtime.js';
import { printAfterWrite } from '../runtime.js';
import { draftPaths, workflowInput } from '../workflow-files.js';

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
			const result = await app.orchestrator.buildContext(jiraKey, {
				materialsFile:
					options.addMaterial === undefined
						? undefined
						: await workflowInput(app, draftPaths(app, jiraKey).materialPath, options.addMaterial),
			});
			await printAfterWrite(app, jiraKey, 'Build Context', { ...result, ...draftPaths(app, jiraKey) });
		});
}
