import { randomUUID } from 'node:crypto';
import { hostedQuestion } from '../../core/approval/decision.js';
import { AppError } from '../../core/shared/errors.js';
import type { FileTaskStore } from '../../core/state/task-store.js';
import type { claimHostControl } from '../../core/state/write-lock.js';

// Keep the challenge in the authenticated controller. Only the resulting CLI instruction goes to Lead.
export async function askHostedApproval(
	control: Awaited<ReturnType<typeof claimHostControl>>,
	store: FileTaskStore,
	key: string,
	threadId: string,
	original = threadId
) {
	const read = async () => {
		const { progress, plan } = await store.loadTask(key);
		if (progress.jiraKey !== key) throw stale();
		return hostedQuestion(progress, plan, threadId, original);
	};
	const stale = () => new AppError('DECISION_EXPIRED', 'Refresh the current decision before confirming.');
	const { fingerprint, ...question } = await read();
	const requestId = randomUUID();
	const expires = Date.now() + 90000;
	let used = false;
	return {
		question: { ...question, requestId, expires },
		async confirm(id: string, reply: string) {
			if (used || id !== requestId || reply !== question.reply || Date.now() >= expires) throw stale();
			used = true;
			await control.authorize(async () => {
				if ((await read()).fingerprint !== fingerprint || Date.now() >= expires) throw stale();
				return { requestId, fingerprint };
			});
			return async () => {
				await control.revoke();
				const progress = await store.loadProgress(key);
				return (
					progress?.runId === question.runId &&
					progress.human?.approvals?.some(
						(a) => a.request?.requestId === requestId && a.request.fingerprint === fingerprint
					)
				);
			};
		},
	};
}
