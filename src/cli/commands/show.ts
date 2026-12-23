import { type Command, Option } from 'commander';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { renderPlanMarkdown } from '../../core/templates/plan-template.js';
import { sections, taskSection, type TaskSection } from '../context/task.js';
import { output } from '../output.js';
import type { QueryContext } from '../runtime.js';
import { printValue, taskFiles } from '../runtime.js';

export function registerShowCommand(program: Command, getApp: () => Promise<QueryContext>): void {
	program
		.command('show')
		.argument('<jiraKey>')
		.description('Show the current stored state for a task')
		.addOption(new Option('--markdown', 'Render the current plan as Markdown').conflicts(['files', 'section']))
		.option('--files', 'Print available task file paths as JSON')
		.addOption(new Option('--section <name>', 'Read a task section as JSON').choices(sections).conflicts('files'))
		.action(async (jiraKey: string, options: { markdown?: boolean; files?: boolean; section?: TaskSection }) => {
			const app = await getApp();
			assertValidJiraKey(jiraKey, app.config.jira.allowedPrefixes);
			if (options.markdown) {
				const plan = await app.taskStore.loadPlan(jiraKey);
				if (!plan) throw Error('No plan available.');
				const content = renderPlanMarkdown(plan);
				if (output.json) return printValue('Plan Markdown', content);
				process.stdout.write(content + '\n');
				return;
			}
			if (options.files) {
				const files = await taskFiles(app, jiraKey);
				if (!Object.keys(files).length)
					throw new Error('Task files missing. Check the project directory and VIBE_STATE_ROOT.');
				if (output.json) return printValue('Task Files', files);
				process.stdout.write(JSON.stringify(files, null, 2) + '\n');
				return;
			}
			if (options.section || output.json) {
				const section = options.section ?? 'summary';
				const value = await taskSection(app, jiraKey, section);
				if (output.json) return printValue('Task ' + section, value);
				process.stdout.write(JSON.stringify(value, null, 2) + '\n');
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
