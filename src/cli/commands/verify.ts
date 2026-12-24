import type { Command } from 'commander';
import { visualBrowserPolicy } from '../../core/portable/brief.js';
import { plain } from '../output.js';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerVerifyCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('screenshot <jiraKey>')
		.description('Retain a final UI screenshot for the active verifier without rerunning checks')
		.requiredOption('--from <file>', 'Local PNG, JPEG or WebP up to 8 MiB')
		.requiredOption('--name <state>', 'Short state label without extension')
		.option('--mock', 'Mark UI evidence captured with simulated data')
		.action(async (key: string, options: { from: string; name: string; mock?: boolean }) => {
			const app = await getApp();
			const saved = await app.orchestrator.portable.screenshot(key, options.from, options.name, options.mock);
			printValue('Verification screenshot', saved);
		});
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
				plain(
					'Reused successful checks from ' +
						result.reusedFrom +
						'. Use reuseAcceptanceIds only for unchanged passed criteria. Recheck all other outcomes.\n'
				);
			printValue('Verify Task', result);
			printValue('Visual browser policy', { instruction: visualBrowserPolicy(process.cwd()) });
			plain(
				`Verification commands finished. Assigned verifiers return evidence and results to Lead for acceptance. For standalone checks run vibe resume ${jiraKey}.\n`
			);
		});
}
