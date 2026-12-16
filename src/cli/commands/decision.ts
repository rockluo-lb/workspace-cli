import type { Command } from 'commander';
import fs from 'fs-extra';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { pendingDecision, recordDecision } from '../../core/approval/decision.js';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { guideLead, printValue, type QueryContext } from '../runtime.js';

export function registerDecisionCommand(
	program: Command,
	getApp: () => Promise<QueryContext>,
	query: () => Promise<QueryContext>
) {
	program
		.command('decision')
		.argument('<jiraKey>')
		.description('Show pending requirement or architecture decisions')
		.option('--confirm', 'Confirm interactively in a human terminal')
		.option('--from <file>', 'Strict host approval JSON')
		.option('--signature <file>', 'Detached host signature')
		.action(async (key: string, opts: { confirm?: boolean; from?: string; signature?: string }) => {
			const { taskStore, config, orchestrator } = await (opts.confirm || opts.from ? getApp() : query());
			assertValidJiraKey(key, config.jira.allowedPrefixes);
			const progress = await taskStore.loadProgress(key);
			if (!progress) throw new Error('Task not found');
			const plan = await taskStore.loadPlan(key);
			const pending = pendingDecision(progress, plan);
			if (!pending?.digest) {
				if (opts.confirm || opts.from || opts.signature) throw new Error('No approvable request');
				return printValue('Decision', pending ?? { message: 'No outstanding decision' });
			}
			const request = {
				kind: 'vibe-human-approval-v1',
				stage: pending.stage,
				jiraKey: key,
				digest: pending.digest,
			};
			printValue('Human decision', {
				request,
				reasons: pending.reasons,
				plan,
				action: progress.portable?.strict
					? 'Host: sign the approval and use --from and --signature'
					: `Human: vibe decision ${key} --confirm`,
			});
			if (!opts.confirm && !opts.from && !opts.signature) return guideLead('decision');
			await orchestrator.portable.ensureIdle(key);
			if (progress.portable?.strict) {
				if (!opts.from || !opts.signature || opts.confirm)
					throw new Error('Strict decisions require --from and --signature');
				await recordDecision(
					taskStore,
					key,
					await fs.readJson(opts.from),
					(await fs.readFile(opts.signature)).toString('base64')
				);
			} else {
				if (!opts.confirm || opts.from || opts.signature || !process.stdin.isTTY || !process.stdout.isTTY)
					throw new Error('Confirm in a human terminal with --confirm');
				const terminal = createInterface({ input: process.stdin, output: process.stdout });
				try {
					const reason = (await terminal.question('Decision and rationale (empty to cancel): ')).trim();
					if (!reason || (await terminal.question(`Type APPROVE ${key} to confirm: `)) !== `APPROVE ${key}`)
						throw new Error('Decision cancelled');
					await recordDecision(taskStore, key, { ...request, approvedBy: userInfo().username, reason });
				} finally {
					terminal.close();
				}
			}
			printValue('Resume', await orchestrator.resumeTask(key));
		});
}
