import type { Command } from 'commander';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { output } from '../output.js';
import type { QueryContext } from '../runtime.js';
import { printValue, taskFiles } from '../runtime.js';

export function registerShowCommand(program: Command, getApp: () => Promise<QueryContext>): void {
	program
		.command('show')
		.argument('<jiraKey>')
		.description('Show the current stored state for a task')
		.option('--files', 'Print available task file paths as JSON')
		.action(async (jiraKey: string, options: { files?: boolean }) => {
			const app = await getApp();
			assertValidJiraKey(jiraKey, app.config.jira.allowedPrefixes);
			if (options.files) {
				const files = await taskFiles(app, jiraKey);
				if (!Object.keys(files).length)
					throw new Error('Task files missing. Check the project directory and VIBE_STATE_ROOT.');
				if (output.json) return printValue('Task Files', files);
				process.stdout.write(JSON.stringify(files, null, 2) + '\n');
				return;
			}
			const [issue, plan, progress] = await Promise.all([
				app.taskStore.loadIssue(jiraKey),
				app.taskStore.loadPlan(jiraKey),
				app.taskStore.loadProgress(jiraKey),
			]);
			printValue('Task Snapshot', { issue, plan, progress });
		});
}
