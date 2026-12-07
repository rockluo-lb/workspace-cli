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
		.option('--signature <path>', 'Binary Ed25519 host signature of exact result JSON bytes')
		.description('Validate and retain the active role result')
		.action(async (key: string, options: { from: string; signature?: string }) => {
			printValue(
				'Accept Result',
				await (
					await getApp()
				).orchestrator.portable.acceptFile(
					key,
					await fs.readFile(options.from),
					options.signature ? await fs.readFile(options.signature) : undefined
				)
			);
		});
	program
		.command('dispatch-cancel')
		.argument('<jiraKey>')
		.option('--stopped', 'Confirm the host worker has already stopped')
		.option('--reason <text>', 'Reason retained with the cancelled attempt')
		.description('Release a stopped worker so a fresh attempt can be dispatched')
		.action(async (key: string, options: { stopped?: boolean; reason?: string }) => {
			printValue(
				'Cancel Dispatch',
				await (await getApp()).orchestrator.portable.cancel(key, options.stopped ?? false, options.reason)
			);
		});
	program
		.command('reviewer-replace')
		.argument('<jiraKey>')
		.requiredOption('--session <id>', 'Replacement native reviewer session')
		.requiredOption('--reason <text>', 'Reason the current reviewer cannot continue')
		.option('--stopped', 'Confirm the old reviewer has stopped')
		.description('Record an explicit reviewer handoff for a strict task')
		.action(async (key: string, options: { session: string; reason: string; stopped?: boolean }) => {
			printValue(
				'Replace Reviewer',
				await (
					await getApp()
				).orchestrator.portable.replaceReviewer(key, options.session, options.reason, options.stopped ?? false)
			);
		});
}
