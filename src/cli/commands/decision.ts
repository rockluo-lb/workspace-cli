import type { Command } from 'commander';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { pendingDecision, recordDecision } from '../../core/approval/decision.js';
import { hash } from '../../core/portable/artifacts.js';
import { AppError } from '../../core/shared/errors.js';
import { output, plain } from '../output.js';
import { guideDecision, guideLead, guideResume, printTaskFiles, printValue, type QueryContext } from '../runtime.js';
import { requireTaskEntry } from '../task-entry.js';

export function registerDecisionCommand(
	program: Command,
	getApp: () => Promise<QueryContext>,
	query: () => Promise<QueryContext>
) {
	program
		.command('decision')
		.argument('<jiraKey>')
		.description('Show pending requirement or architecture decisions')
		.option('--approve <id>', 'Lead records explicit chat approval of the displayed decision')
		.option('--reply <text>', 'Exact user approval reply for --approve')
		.option('--confirm', 'Optional manual terminal confirmation')
		.action(async (key: string, opts: { approve?: string; reply?: string; confirm?: boolean }) => {
			const chat = opts.approve !== undefined || opts.reply !== undefined;
			if (chat && (!opts.approve || !opts.reply?.trim() || opts.confirm))
				throw new Error('Chat approval requires only --approve <id> and --reply <explicit user approval>');
			const writing = chat || opts.confirm;
			const app = await (writing ? getApp() : query());
			const { taskStore, orchestrator } = app;
			const progress = await requireTaskEntry(app, key);
			if (!writing) await printTaskFiles(app, key);
			const plan = await taskStore.loadPlan(key);
			const pending = pendingDecision(progress, plan);
			if (!pending?.digest) {
				if (writing) throw new AppError('DECISION_EXPIRED', 'No approvable request');
				printValue('Decision', pending ?? { message: 'No outstanding decision' });
				if (pending) return guideDecision(pending);
				return guideLead('advance', `vibe resume ${key}`);
			}
			const combined = pending.second;
			const subject = combined ? '需求范围及架构方案' : pending.stage === 'requirement' ? '需求范围' : '架构方案';
			const approvalId = 'D-' + (combined ? hash(pending.digest + combined.digest) : pending.digest).slice(0, 12);
			const request = {
				kind: 'vibe-human-approval-v1',
				stage: pending.stage,
				jiraKey: key,
				digest: pending.digest,
			};
			if (!writing) {
				const question = {
					title: `${key} · 是否同意本次${subject}？`,
					options: [`同意本次${subject}`, '需要调整', '暂停本次任务'],
				};
				printValue('Human decision', {
					question,
					approvalId,
					request,
					reasons: pending.reasons,
					architecture: combined,
					plan,
					action: 'Ask in Simplified Chinese. Record the exact reply only after explicit approval of this decision.',
				});
				if (output.json) return guideLead('decision', pending.nextAction);
				plain(
					`After explicit approval, run the command with the exact user reply after --reply · vibe decision ${key} --approve ${approvalId} --reply\n`
				);
				plain(
					'Lead · ASK_USER · Ask the user in Simplified Chinese through the host question tool or directly in chat. Explain scope, impact and recommendation. Wait for the answer and run the command yourself.\n' +
						JSON.stringify(question) +
						'\n'
				);
				return;
			}
			await orchestrator.portable.ensureIdle(key);
			if (chat) {
				if (opts.approve !== approvalId && (combined || opts.approve !== pending.digest))
					throw new AppError(
						'DECISION_EXPIRED',
						'Decision changed. Inspect the current decision and ask the user again.'
					);
				// The host interprets free text. Never accept the non-approval choices or a bare request to continue.
				const reply = opts.reply!.trim().replace(/[。.!！\s]+$/u, '');
				if (
					!reply ||
					(combined &&
						reply !== '同意本次' + subject &&
						!/^(?:两项|两者|需求(?:范围)?和架构(?:方案)?)(?:我)?(?:都|均|全部|一起)?(?:同意|确认|批准|通过)$/u.test(
							reply
						)) ||
					/^(继续|继续执行|继续推进|下一步|continue|proceed|next|需要调整|调整范围|暂停本次任务|暂停|拒绝|不同意|不批准|no|stop|cancel)$/iu.test(
						reply
					) ||
					reply === (pending.stage === 'requirement' ? '同意本次架构方案' : '同意本次需求范围')
				)
					throw new AppError(
						'PLAN_NOT_APPROVED',
						'No explicit approval for this decision. Apply the requested changes, pause or clarify with the user.'
					);
				await recordDecision(
					taskStore,
					key,
					{
						...request,
						approvedBy: 'host-chat:' + userInfo().username,
						reason: opts.reply,
					},
					undefined,
					combined?.digest
				);
			} else {
				if (!opts.confirm || !process.stdin.isTTY || !process.stdout.isTTY)
					throw new Error('Confirm in a human terminal with --confirm');
				const terminal = createInterface({ input: process.stdin, output: process.stdout });
				try {
					const reason = (await terminal.question('Decision and rationale (empty to cancel): ')).trim();
					if (
						!reason ||
						(await terminal.question(`Type APPROVE ${key} to confirm ${subject}: `)) !== `APPROVE ${key}`
					)
						throw new Error('Decision cancelled');
					await recordDecision(
						taskStore,
						key,
						{ ...request, approvedBy: userInfo().username, reason },
						undefined,
						combined?.digest
					);
				} finally {
					terminal.close();
				}
			}
			const result = await orchestrator.resumeTask(key).catch(() => undefined);
			if (!result) return guideLead('recover', `Decision recorded. Do not resubmit. Run vibe resume ${key}.`);
			printValue('Resume', result);
			guideResume(result);
		});
}
