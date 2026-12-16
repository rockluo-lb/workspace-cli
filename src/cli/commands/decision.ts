import type { Command } from 'commander';
import fs from 'fs-extra';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { pendingDecision, recordDecision } from '../../core/approval/decision.js';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { guideLead, printTaskFiles, printValue, type QueryContext } from '../runtime.js';

export function registerDecisionCommand(
	program: Command,
	getApp: () => Promise<QueryContext>,
	query: () => Promise<QueryContext>
) {
	program
		.command('decision')
		.argument('<jiraKey>')
		.description('Show pending requirement or architecture decisions')
		.option('--approve <digest>', 'Lead records explicit chat approval of the displayed decision')
		.option('--reply <text>', 'Exact user approval reply for --approve')
		.option('--confirm', 'Optional manual terminal confirmation')
		.option('--from <file>', 'Strict host approval JSON')
		.option('--signature <file>', 'Detached host signature')
		.action(
			async (
				key: string,
				opts: { approve?: string; reply?: string; confirm?: boolean; from?: string; signature?: string }
			) => {
				const chat = opts.approve !== undefined || opts.reply !== undefined;
				if (
					chat &&
					(!opts.approve ||
						!opts.reply?.trim() ||
						opts.confirm ||
						opts.from !== undefined ||
						opts.signature !== undefined)
				)
					throw new Error(
						'Chat approval requires only --approve <digest> and --reply <explicit user approval>'
					);
				const writing = chat || opts.confirm || opts.from !== undefined || opts.signature !== undefined;
				const app = await (writing ? getApp() : query());
				const { taskStore, config, orchestrator } = app;
				assertValidJiraKey(key, config.jira.allowedPrefixes);
				const progress = await taskStore.loadProgress(key);
				if (!progress) throw new Error('Task not found');
				if (!writing) await printTaskFiles(app, key);
				const plan = await taskStore.loadPlan(key);
				const pending = pendingDecision(progress, plan);
				if (!pending?.digest) {
					if (writing) throw new Error('No approvable request');
					printValue('Decision', pending ?? { message: 'No outstanding decision' });
					return guideLead(pending ? 'decision' : 'advance');
				}
				const request = {
					kind: 'vibe-human-approval-v1',
					stage: pending.stage,
					jiraKey: key,
					digest: pending.digest,
				};
				if (!writing) {
					printValue('Human decision', {
						request,
						reasons: pending.reasons,
						plan,
						action: progress.portable?.strict
							? '可信宿主在用户明确同意后签名并执行 --from 和 --signature'
							: '宿主在对话中提问，用户明确同意当前事项后由宿主记录原话',
					});
					if (!progress.portable?.strict)
						process.stdout.write(
							`宿主收到明确同意后执行，--reply 后传入用户原话 · vibe decision ${key} --approve ${pending.digest} --reply\n`
						);
					return guideLead('decision');
				}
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
				} else if (chat) {
					if (opts.approve !== pending.digest)
						throw new Error('Decision changed. Inspect the current decision and ask the user again.');
					await recordDecision(taskStore, key, {
						...request,
						approvedBy: 'host-chat:' + userInfo().username,
						reason: opts.reply,
					});
				} else {
					if (!opts.confirm || opts.from || opts.signature || !process.stdin.isTTY || !process.stdout.isTTY)
						throw new Error('Confirm in a human terminal with --confirm');
					const terminal = createInterface({ input: process.stdin, output: process.stdout });
					try {
						const reason = (await terminal.question('Decision and rationale (empty to cancel): ')).trim();
						if (
							!reason ||
							(await terminal.question(`Type APPROVE ${key} to confirm: `)) !== `APPROVE ${key}`
						)
							throw new Error('Decision cancelled');
						await recordDecision(taskStore, key, { ...request, approvedBy: userInfo().username, reason });
					} finally {
						terminal.close();
					}
				}
				const result = await orchestrator.resumeTask(key);
				printValue('Resume', result);
				guideLead(result.decision ? 'decision' : 'advance');
			}
		);
}
