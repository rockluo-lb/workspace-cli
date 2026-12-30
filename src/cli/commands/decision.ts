import type { Command } from 'commander';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { type ApprovalDecision, pendingDecision, recordDecision } from '../../core/approval/decision.js';
import { AppError } from '../../core/shared/errors.js';
import type { ExecutionPlan } from '../../core/shared/types.js';
import { output, plain } from '../output.js';
import { guideDecision, guideLead, guideResume, printTaskFiles, printValue, type QueryContext } from '../runtime.js';
import { requireTaskEntry } from '../task-entry.js';
import { waitDecision } from './wait-decision.js';

function showDecision(key: string, pending: ApprovalDecision, plan: ExecutionPlan | null) {
	const { second: combined, question, approvalId } = pending;
	const request = approvalRequest(key, pending);
	printValue('Human decision', {
		question,
		approvalId,
		request,
		reasons: pending.reasons,
		architecture: combined,
		plan,
		action: 'Ask in Simplified Chinese using question.options verbatim. Explain the proposal separately. Record the exact reply only after explicit approval of this decision.',
	});
	if (output.json) return guideLead('decision', pending.nextAction);
	plain(
		`After explicit approval, run the command with the exact user reply after --reply · vibe decision ${key} --approve ${approvalId} --reply\n`
	);
	plain(
		'Lead · ASK_USER · Ask the user in Simplified Chinese through the host question tool or directly in chat. Use question.options verbatim. Explain scope, impact and recommendation separately. Wait for the answer and run the command yourself.\n' +
			JSON.stringify(question) +
			'\n'
	);
}

function approvalRequest(key: string, pending: ApprovalDecision) {
	return {
		kind: 'vibe-human-approval-v1',
		stage: pending.stage,
		jiraKey: key,
		digest: pending.digest,
	};
}

function chatApproval(pending: ApprovalDecision, id: string, raw: string) {
	const { second: combined, subject, approvalId } = pending;
	if (id !== approvalId && (combined || id !== pending.digest))
		throw new AppError(
			'DECISION_EXPIRED',
			'Decision changed. Inspect the current decision and ask the user again.'
		);
	// Match explicit consent only. Keep the original reply unchanged in the receipt.
	const reply = raw.trim().replace(/[。.!！\s]+$/u, '');
	const explicit = combined
		? /^(?:两项|两者|需求(?:范围)?和架构(?:方案)?)(?:我)?(?:都|均|全部|一起)?(?:同意|确认|批准|通过)$/u.test(reply)
		: /^(?:我)?(?:同意|批准|确认|通过)(?:[，,]?继续(?:执行|推进)?)?$|^(?:i approve|approved?|yes)$/iu.test(reply);
	if (
		!explicit &&
		!['同意', '批准', '确认'].some((verb) => reply === verb + '本次' + subject || reply === verb + subject)
	)
		throw new AppError(
			'PLAN_NOT_APPROVED',
			'No explicit approval for this decision. Apply the requested changes, pause or clarify with the user.'
		);
	return { approvedBy: 'host-chat:' + userInfo().username, reason: raw };
}

async function terminalApproval(key: string, subject: string) {
	if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Confirm in a human terminal with --confirm');
	const terminal = createInterface({ input: process.stdin, output: process.stdout });
	try {
		const reason = (await terminal.question('Decision and rationale (empty to cancel): ')).trim();
		if (!reason || (await terminal.question(`Type APPROVE ${key} to confirm ${subject}: `)) !== `APPROVE ${key}`)
			throw new Error('Decision cancelled');
		return { approvedBy: userInfo().username, reason };
	} finally {
		terminal.close();
	}
}

interface DecisionOptions {
	approve?: string;
	reply?: string;
	confirm?: boolean;
	wait?: true | string;
	timeout?: string;
}

function decisionMode(opts: DecisionOptions) {
	const { approve, reply, confirm, wait, timeout } = opts;
	const chat = approve !== undefined || reply !== undefined;
	if (chat && (!approve || !reply?.trim() || confirm))
		throw new Error('Chat approval requires only --approve <id> and --reply <explicit user approval>');
	if ((wait !== undefined && (chat || confirm)) || (timeout !== undefined && wait === undefined))
		throw new AppError(
			'PLAN_INVALID',
			'Use --wait [approvalId] [--timeout SECONDS] separately from approval options.'
		);
	if (wait !== undefined) return { kind: 'wait', expected: wait, seconds: Number(timeout ?? 120) } as const;
	if (approve && reply) return { kind: 'chat', approve, reply } as const;
	return { kind: confirm ? 'terminal' : 'show' } as const;
}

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
		.option('--wait [approvalId]', 'Wait read-only for this decision in the current run')
		.option('--timeout <seconds>', 'Maximum decision wait, 1–3600 seconds (default 120)')
		.option('--confirm', 'Optional manual terminal confirmation')
		.action(async (key: string, opts: DecisionOptions) => {
			const mode = decisionMode(opts);
			const writing = mode.kind === 'chat' || mode.kind === 'terminal';
			const app = await (writing ? getApp() : query());
			const { taskStore, orchestrator } = app;
			const progress = await requireTaskEntry(app, key);
			if (mode.kind === 'wait') return waitDecision(app, key, mode.expected, mode.seconds);
			if (!writing) await printTaskFiles(app, key);
			const plan = await taskStore.loadPlan(key);
			const pending = pendingDecision(progress, plan);
			if (!writing && pending && progress.portable) {
				const active = await orchestrator.portable.activeAction(key);
				if (active) {
					printValue('Active dispatch', active);
					return guideLead(active.actionKind === 'wait' ? 'wait' : 'recover', active.nextAction);
				}
			}
			if (!pending?.digest) {
				if (writing) throw new AppError('DECISION_EXPIRED', 'No approvable request');
				printValue('Decision', pending ?? { message: 'No outstanding decision' });
				if (pending) return guideDecision(pending);
				return guideLead('advance', `vibe resume ${key}`);
			}
			if (!writing) return showDecision(key, pending, plan);
			await orchestrator.portable.ensureIdle(key);
			const consent =
				mode.kind === 'chat'
					? chatApproval(pending, mode.approve, mode.reply)
					: await terminalApproval(key, pending.subject);
			await recordDecision(
				taskStore,
				key,
				{ ...approvalRequest(key, pending), ...consent },
				undefined,
				pending.second?.digest
			);
			const result = await orchestrator.resumeTask(key).catch(() => undefined);
			if (!result) return guideLead('recover', `Decision recorded. Do not resubmit. Run vibe resume ${key}.`);
			printValue('Resume', result);
			guideResume(result);
		});
}
