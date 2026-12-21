import type { Command } from 'commander';
import { plain } from '../output.js';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerVerifyCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('verify')
		.argument('<jiraKey>')
		.description('Run task-level verification commands')
		.option(
			'--resume-checks',
			'Reuse matching successful checks after an external blocker only if the check environment is unchanged'
		)
		.action(async (jiraKey: string, options: { resumeChecks?: boolean }) => {
			const app = await getApp();
			const result = await app.orchestrator.verifyTask(jiraKey, options.resumeChecks);
			if (result.reusedFrom)
				plain('Reused successful checks from ' + result.reusedFrom + '. Submit fresh acceptance evidence.\n');
			printValue('Verify Task', result);
			plain(
				`Verification commands finished. Assigned verifiers return evidence and results to Lead for acceptance. For standalone checks run vibe resume ${jiraKey}.\n`
			);
		});
}
