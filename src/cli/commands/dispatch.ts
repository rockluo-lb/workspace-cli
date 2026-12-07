import type { Command } from 'commander';
import fs from 'fs-extra';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerDispatchCommands(program: Command, getApp: () => Promise<AppContext>) {
	program
		.command('dispatch')
		.argument('<jiraKey>')
		.requiredOption('--attempt <id>', 'Attempt returned by vibe brief')
		.requiredOption('--session <id>', 'Session or agent ID of the host-created worker')
		.description('Register a worker created by the host (any agent runtime); this command does not spawn it')
		.action(async (key: string, options: { attempt: string; session: string }) => {
			printValue(
				'Register Dispatch',
				await (await getApp()).orchestrator.portable.dispatch(key, options.attempt, options.session)
			);
		});
	program
		.command('result')
		.argument('<jiraKey>')
		.requiredOption('--from <path>', 'Role-result JSON returned by the worker')
		.description('Validate and retain the active role result')
		.action(async (key: string, options: { from: string }) => {
			printValue(
				'Accept Result',
				await (await getApp()).orchestrator.portable.accept(key, await fs.readJson(options.from))
			);
		});
	program
		.command('dispatch-cancel')
		.argument('<jiraKey>')
		.option('--stopped', 'Confirm the host worker has already stopped')
		.description('Release a stopped worker so a fresh attempt can be dispatched')
		.action(async (key: string, options: { stopped?: boolean }) => {
			printValue(
				'Cancel Dispatch',
				await (await getApp()).orchestrator.portable.cancel(key, options.stopped ?? false)
			);
		});
}
