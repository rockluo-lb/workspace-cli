import { userInfo } from 'node:os';
import type {
	DashboardAction,
	DecisionAction,
	DecisionInput,
	FeedbackInput,
	FixInput,
	Task,
} from '../../contracts/dashboard.js';
import { pendingDecision, recordDecision } from '../../core/approval/decision.js';
import { createQueryApp } from '../../core/create-app.js';
import { hash, planVersion } from '../../core/portable/artifacts.js';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { acquireWriteLock } from '../../core/state/write-lock.js';
import type { dashboardQueries } from '../queries/dashboard.js';

export type Confirmation = (
	task: Task,
	action: DashboardAction,
	reason: string,
	signal: AbortSignal,
	acceptance?: { id: string; text: string; files: string[] }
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

export type DashboardRequest =
	| { action: DecisionAction; input: DecisionInput }
	| { action: 'feedback'; input: FeedbackInput }
	| { action: 'fixes'; input: FixInput };
export function dashboardCommands(
	root: string,
	queries: Awaited<ReturnType<typeof dashboardQueries>>,
	confirm: Confirmation
) {
	let waiting = false;
	return async (key: string, submission: DashboardRequest, signal: AbortSignal) => {
		const { action, input } = submission;
		const { taskStore, config, orchestrator, stateRoot } = await createQueryApp(root);
		assertValidJiraKey(key, config.jira.allowedPrefixes);
		const request = { requestId: input.requestId, fingerprint: hash(JSON.stringify([key, action, input])) };
		async function check(commit: boolean) {
			const release = await acquireWriteLock(stateRoot, key);
			try {
				if (signal.aborted) throw new DecisionError(403, '会话或确认已过期。');
				const { task } = await queries.fresh(key).catch(() => {
					throw stale();
				});
				const p = await taskStore.loadProgress(key);
				const plan = await taskStore.loadPlan(key);
				if (!p || !plan || task.runId !== input.runId || p.jiraKey !== key || plan.jiraKey !== key)
					throw stale();
				if (p.portable?.strict) throw new DecisionError(403, 'Strict 任务仅允许可信宿主签名。');
				const previous = [
					...(p.human?.approvals ?? []).map((a) => a.request),
					...(p.human?.changes ?? []).map((c) => c.request),
					...(p.acceptanceFeedback ?? []).flatMap((f) => [f.request, f.fix?.request]),
				].find((r) => r?.requestId === request.requestId);
				if (previous) {
					if (previous.fingerprint !== request.fingerprint) throw stale();
					return;
				}
				if (task.revision !== input.revision) throw stale();
				await orchestrator.portable.ensureIdle(key).catch(() => {
					throw stale();
				});
				if (signal.aborted) throw new DecisionError(403, '会话或确认已过期。');
				const actor = userInfo().username;
				if (action === 'feedback' || action === 'fixes') {
					const item = task.matrix.find((c) => c.id === input.acceptanceId);
					if (!item?.canFeedback || item.attemptId !== input.attemptId || input.runId !== p.portable?.runId)
						throw stale();
					const acceptance = { id: item.id, text: item.text, files: [] as string[] };
					if (action === 'feedback') {
						if (!commit) return { task, reason: input.reason, acceptance };
						await taskStore.saveProgress(key, {
							...p,
							acceptanceFeedback: [
								...(p.acceptanceFeedback ?? []),
								{
									request,
									runId: input.runId,
									acceptanceId: item.id,
									attemptId: input.attemptId,
									reason: input.reason,
									author: actor,
									at: new Date().toISOString(),
								},
							],
						});
						return;
					}
					const feedback = item.feedback.find((f) => f.id === input.feedbackId);
					if (!feedback?.canFix || new Set(input.fileIndexes).size !== input.fileIndexes.length)
						throw stale();
					acceptance.files = input.fileIndexes.map((i) => {
						const file = item.repairFiles[i];
						if (!file) throw stale();
						return file;
					});
					if (!commit) return { task, reason: feedback.reason, acceptance };
					await orchestrator.addFixStep(key, 'address acceptance feedback for ' + item.id, acceptance.files, {
						acceptanceIds: [item.id],
						description: 'Acceptance feedback (' + item.id + '): ' + feedback.reason,
						feedback: { id: feedback.id, request, author: actor },
					});
					return;
				}
				const pending = pendingDecision(p, plan);
				if (!pending?.digest || pending.digest !== input.digest || !task.availableActions.includes(action))
					throw stale();
				if (!commit) return { task, reason: input.reason, acceptance: undefined };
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
			const prompt = await check(false);
			if (!prompt) return;
			// Never hold a task lock while a human reads the prompt.
			if (!(await confirm(prompt.task, action, prompt.reason, signal, prompt.acceptance)))
				throw new DecisionError(403, '终端未确认或已取消。');
			await check(true);
		} finally {
			waiting = false;
		}
	};
}
