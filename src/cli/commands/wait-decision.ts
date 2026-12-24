import { setTimeout as delay } from 'node:timers/promises';
import { pendingDecision } from '../../core/approval/decision.js';
import { planVersion } from '../../core/portable/artifacts.js';
import { AppError } from '../../core/shared/errors.js';
import type { QueryContext } from '../runtime.js';
import { guideLead, printValue } from '../runtime.js';

export async function waitDecision(app: QueryContext, key: string, expected: string | true, seconds: number) {
	if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600)
		throw new AppError('PLAN_INVALID', 'Use --timeout with 1 to 3600 seconds.');
	const { taskStore } = app;
	const { progress, plan } = await taskStore.loadTask(key);
	const pending = pendingDecision(progress, plan);
	const resume = 'vibe resume ' + key + ' --json';
	const changed = () => {
		printValue('Decision wait', { status: 'changed', approvalId: expected === true ? undefined : expected });
		guideLead('recover', resume);
	};
	if (!plan || !pending?.digest || (expected !== true && expected !== pending.approvalId)) return changed();
	const { approvalId, second } = pending;
	const version = planVersion(plan);
	const deadline = performance.now() + seconds * 1000;
	for (;;) {
		await delay(Math.min(1000, deadline - performance.now()));
		const { progress: current, plan: latest } = await taskStore.loadTask(key);
		if (
			!latest ||
			current.runId !== progress.runId ||
			current.portable?.runId !== progress.portable?.runId ||
			current.targetRoot !== progress.targetRoot ||
			current.jiraKey !== key ||
			current.status === 'aborted' ||
			current.requirementsHash !== progress.requirementsHash ||
			planVersion(latest) !== version
		)
			return changed();
		const next = pendingDecision(current, latest);
		if (!next?.digest || next.decisionDigest !== pending.decisionDigest) {
			const change = current.human?.changes?.at(-1);
			if (next?.action === 'revise' && change?.planHash === version && change.stage === pending.stage) {
				printValue('Decision wait', {
					status: 'request-changes',
					approvalId,
					reply: change.reason,
					source: 'dashboard',
				});
			} else {
				const added = current.human?.approvals?.slice(progress.human?.approvals?.length ?? 0) ?? [];
				const first = added[0];
				if (
					next ||
					!first ||
					first.value.digest !== pending.digest ||
					(second && added[1]?.value.digest !== second.digest)
				)
					return changed();
				printValue('Decision wait', {
					status: 'approved',
					approvalId,
					reply: first.value.reason,
					source: first.request
						? 'dashboard'
						: first.value.approvedBy.startsWith('host-chat:')
							? 'chat'
							: 'terminal',
				});
			}
			return guideLead('advance', resume);
		}
		if (performance.now() >= deadline) {
			printValue('Decision wait', { status: 'timeout', approvalId });
			return guideLead('pending', resume);
		}
	}
}
