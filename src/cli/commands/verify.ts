import type { Command } from 'commander';
import { plain } from '../output.js';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerVerifyCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('verify')
		.argument('<jiraKey>')
		.description('Run task-level verification commands')
		.action(async (jiraKey: string) => {
			const app = await getApp();
			const result = await app.orchestrator.verifyTask(jiraKey);
			printValue('Verify Task', result);
			plain(
				`Verification commands finished. Assigned verifiers return evidence and results to Lead for acceptance. For standalone checks run vibe resume ${jiraKey}.\n`
			);
		});
}
