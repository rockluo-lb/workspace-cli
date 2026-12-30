import { userInfo } from 'node:os';
import type {
	DashboardAction,
	DecisionAction,
	DecisionInput,
	FeedbackInput,
	FixInput,
	Task,
} from '../../contracts/dashboard.js';
import { recordDecision, type DecisionRequest } from '../../core/approval/decision.js';
import { createQueryApp } from '../../core/create-app.js';
import { hash, planVersion } from '../../core/portable/artifacts.js';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { acquireWriteLock } from '../../core/state/write-lock.js';
import { acceptanceDetails } from '../queries/acceptance.js';
import { currentActivity, decisionActions, type Activity } from '../queries/activity.js';
import { redact } from '../queries/files.js';

export type Confirmation = (
	task: Pick<Task, 'jiraKey' | 'title' | 'runId' | 'revision'> & {
		plan: { summary: string };
		pendingDecision?: { digest?: string; stage: string };
	},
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

type PromptTask = Parameters<Confirmation>[0];

function isReplay(p: Activity['p'], request: DecisionRequest) {
	const previous = [
		...(p.human?.approvals ?? []).map((a) => a.request),
		...(p.human?.changes ?? []).map((c) => c.request),
		...(p.acceptanceFeedback ?? []).flatMap((f) => [f.request, f.fix?.request]),
	].find((r) => r?.requestId === request.requestId);
	if (!previous) return false;
	if (previous.fingerprint !== request.fingerprint) throw stale();
	return true;
}

export function dashboardCommands(
	root: string,
	permissions: { approvals: boolean; feedback: boolean },
	confirm: Confirmation
) {
	let waiting = false;
	return async (key: string, command: DashboardRequest, signal: AbortSignal) => {
		const submission = { ...command };
		const { action, input } = submission;
		const app = await createQueryApp(root);
		const { taskStore, config, orchestrator, stateRoot } = app;
		assertValidJiraKey(key, config.jira.allowedPrefixes);
		const request = { requestId: input.requestId, fingerprint: hash(JSON.stringify([key, action, input])) };

		async function handleAcceptance(
			{ action, input }: Extract<DashboardRequest, { action: 'feedback' | 'fixes' }>,
			state: Activity,
			task: PromptTask,
			actor: string,
			commit: boolean
		) {
			const { p } = state;
			const item = acceptanceDetails(state, permissions.feedback).matrix.find((c) => c.id === input.acceptanceId);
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
			if (!feedback?.canFix || new Set(input.fileIndexes).size !== input.fileIndexes.length) throw stale();
			acceptance.files = input.fileIndexes.map((i) => {
				const file = item.repairFiles[i];
				if (!file) throw stale();
				return file;
			});
			if (!commit) return { task, reason: feedback.reason, acceptance };
			await orchestrator.startFix(key, '修复验收反馈 ' + item.id, acceptance.files, {
				failedAcceptance: input.failed ? item.id : undefined,
				acceptanceIds: [item.id],
				description: '验收反馈 (' + item.id + '): ' + feedback.reason,
				feedback: { id: feedback.id, request, author: actor },
			});
		}

		async function handleDecision(
			{ action, input }: Extract<DashboardRequest, { action: DecisionAction }>,
			state: Activity,
			plan: NonNullable<Activity['plan']>,
			task: PromptTask,
			actor: string,
			commit: boolean
		) {
			const { pending, p } = state;
			if (
				!pending?.digest ||
				pending.decisionDigest !== input.digest ||
				!decisionActions(state, permissions.approvals).includes(action)
			)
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
						approvedBy: 'dashboard:' + actor,
					},
					request,
					pending.second?.digest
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
		}

		async function check(commit: boolean) {
			const release = await acquireWriteLock(stateRoot, key);
			try {
				if (signal.aborted) throw new DecisionError(403, '会话或确认已过期。');
				const state = await currentActivity(root, app, key).catch(() => {
					throw stale();
				});
				const { p, plan, pending, revision, runId } = state;
				if (!plan || runId !== input.runId) throw stale();
				const task = {
					jiraKey: key,
					title: redact(state.issue.summary),
					runId,
					revision,
					plan: { summary: redact(plan.summary) },
					pendingDecision: pending && { digest: pending.digest, stage: pending.stage },
				};
				if (isReplay(p, request)) return;
				if (revision !== input.revision) throw stale();
				await orchestrator.portable.ensureIdle(key).catch(() => {
					throw stale();
				});
				if (signal.aborted) throw new DecisionError(403, '会话或确认已过期。');
				const actor = userInfo().username;
				// Await the write before releasing the task lock.
				if (submission.action === 'feedback' || submission.action === 'fixes') {
					return await handleAcceptance(submission, state, task, actor, commit);
				}
				return await handleDecision(submission, state, plan, task, actor, commit);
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
			const item = prompt.acceptance;
			if (
				!(await confirm(
					prompt.task,
					action,
					redact(prompt.reason),
					signal,
					item && { id: redact(item.id), text: redact(item.text), files: item.files.map(redact) }
				))
			)
				throw new DecisionError(403, '终端未确认或已取消。');
			await check(true);
		} finally {
			waiting = false;
		}
	};
}
