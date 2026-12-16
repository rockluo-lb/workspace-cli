import type { Command } from 'commander';
import type { QueryContext } from '../runtime.js';
import { guideLead, printValue } from '../runtime.js';

export function registerResumeCommand(program: Command, getApp: () => Promise<QueryContext>): void {
	program
		.command('resume')
		.argument('<jiraKey>')
		.description('Show the next recommended action for a task')
		.action(async (jiraKey: string) => {
			const app = await getApp();
			const result = await app.orchestrator.resumeTask(jiraKey);
			printValue('Resume Task', result);
			guideLead(result.decision ? 'decision' : result.status === 'context_ready' ? 'context' : 'advance');
		});
}
