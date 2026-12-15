import { userInfo } from 'node:os';
import type { DecisionAction, DecisionInput, Task } from '../../contracts/dashboard.js';
import { pendingDecision, recordDecision } from '../../core/approval/decision.js';
import { createQueryApp } from '../../core/create-app.js';
import { hash, planVersion } from '../../core/portable/artifacts.js';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { acquireWriteLock } from '../../core/state/write-lock.js';
import type { dashboardQueries } from '../queries/dashboard.js';

export type Confirmation = (
	task: Task,
	action: DecisionAction,
	reason: string,
	signal: AbortSignal
) => Promise<boolean>;
export class DecisionError extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message);
	}
}
const stale = () => new DecisionError(409, '任务、方案或派发状态已变化，请刷新后重新查看。');

export function decisionCommands(
	root: string,
	queries: Awaited<ReturnType<typeof dashboardQueries>>,
	confirm: Confirmation
) {
	let waiting = false;
	return async (key: string, action: DecisionAction, input: DecisionInput, signal: AbortSignal) => {
		const { taskStore, config, orchestrator, stateRoot } = await createQueryApp(root);
		assertValidJiraKey(key, config.jira.allowedPrefixes);
		const request = { requestId: input.requestId, fingerprint: hash(JSON.stringify([key, action, input])) };
		async function check(commit: boolean) {
			const release = await acquireWriteLock(stateRoot, key);
			try {
				if (signal.aborted) throw new DecisionError(403, '会话或确认已过期。');
				const { task } = await queries.get(key).catch(() => {
					throw stale();
				});
				const p = await taskStore.loadProgress(key);
				const plan = await taskStore.loadPlan(key);
				if (!p || !plan || task.runId !== input.runId || p.jiraKey !== key || plan.jiraKey !== key)
					throw stale();
				if (p.portable?.strict) throw new DecisionError(403, 'Strict 任务仅允许可信宿主签名。');
				const previous = [...(p.human?.approvals ?? []), ...(p.human?.changes ?? [])].find(
					(entry) => entry.request?.requestId === request.requestId
				);
				if (previous) {
					if (previous.request?.fingerprint !== request.fingerprint) throw stale();
					return;
				}
				const pending = pendingDecision(p, plan);
				if (
					!pending?.digest ||
					pending.digest !== input.digest ||
					task.revision !== input.revision ||
					!task.availableActions.includes(action)
				)
					throw stale();
				await orchestrator.portable.ensureIdle(key).catch(() => {
					throw stale();
				});
				if (!commit) return task;
				if (signal.aborted) throw new DecisionError(403, '会话或确认已过期。');
				const actor = userInfo().username;
				if (action === 'approve') {
					await recordDecision(
						taskStore,
						key,
						{
							kind: 'vibe-human-approval-v1',
							stage: pending.stage,
							jiraKey: key,
							digest: pending.digest,
							reason: input.reason,
							approvedBy: actor,
						},
						undefined,
						request
					);
				} else {
					const change = {
						request,
						stage: pending.stage,
						planHash: planVersion(plan),
						reason: input.reason,
						requestedBy: actor,
						at: new Date().toISOString(),
					};
					await taskStore.saveProgress(key, {
						...p,
						human: {
							...p.human,
							revision: (p.human?.revision ?? 0) + 1,
							changes: [...(p.human?.changes ?? []), change],
						},
					});
				}
			} finally {
				await release();
			}
		}
		if (waiting) throw new DecisionError(409, '终端已有确认请求，请等候后刷新。');
		waiting = true;
		try {
			const task = await check(false);
			if (!task) return;
			// Never hold a task lock while a human reads the prompt.
			if (!(await confirm(task, action, input.reason, signal)))
				throw new DecisionError(403, '终端未确认或已取消。');
			await check(true);
		} finally {
			waiting = false;
		}
	};
}
