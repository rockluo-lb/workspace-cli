import type { Command } from 'commander';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerStartCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('start')
		.argument('<jiraKey>')
		.option('--issue <path>', 'Start a portable task from a retrieved Jira snapshot')
		.option('--strict', 'Require delegated plan and branch review, signed results, and a managed branch')
		.option('--host-enforced', 'Confirm the host isolates worker identities, signing, state, and write permissions')
		.option('--host-public-key <path>', 'Host Ed25519 public key in PEM format for strict role results')
		.option(
			'--skill <path>',
			'Absolute skill file to retain for the run (repeatable)',
			(value: string, all: string[]) => [...all, value],
			[] as string[]
		)
		.option('--lead-session <id>', 'Host main session ID for a portable task')
		.option('--source <path>', 'Read-only source repository for a migration')
		.option('--confirm-target', 'Confirm the current directory is the only repository to modify')
		.description('Initialize a Jira-driven task workflow')
		.action(
			async (
				jiraKey: string,
				options: {
					source?: string;
					confirmTarget?: boolean;
					issue?: string;
					leadSession?: string;
					strict?: boolean;
					hostEnforced?: boolean;
					hostPublicKey?: string;
					skill: string[];
				}
			) => {
				const app = await getApp();
				const result = await app.orchestrator.startTask(jiraKey, {
					sourceRoot: options.source,
					issueFile: options.issue,
					leadSessionId: options.leadSession,
					confirmTarget: options.confirmTarget,
					strict: options.strict,
					hostEnforced: options.hostEnforced,
					hostPublicKey: options.hostPublicKey,
					skillFiles: options.skill,
				});
				printValue('Start Task', result);
			}
		);
}
