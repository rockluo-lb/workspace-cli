import type { Command } from 'commander';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerStartCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('start')
		.argument('<jiraKey>')
		.option('--issue <path>', 'Start a portable task from a retrieved Jira snapshot')
		.option('--lead-session <id>', 'Host main session ID for a portable task')
		.option('--source <path>', 'Read-only source repository for a migration')
		.option('--confirm-target', 'Confirm the current directory is the only repository to modify')
		.description('Initialize a Jira-driven task workflow')
		.action(
			async (
				jiraKey: string,
				options: { source?: string; confirmTarget?: boolean; issue?: string; leadSession?: string }
			) => {
				const app = await getApp();
				const result = await app.orchestrator.startTask(jiraKey, {
					sourceRoot: options.source,
					issueFile: options.issue,
					leadSessionId: options.leadSession,
					confirmTarget: options.confirmTarget,
				});
				printValue('Start Task', result);
			}
		);
}
