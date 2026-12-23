import { acceptanceMapping, repairFiles } from '../../core/portable/acceptance.js';
import type { AcceptanceFeedback, ExecutionPlan, ProgressState } from '../../core/shared/types.js';
import type { Activity } from './activity.js';
function feedbackState(
	feedback: AcceptanceFeedback,
	fixes: ProgressState['fixes'],
	steps: ExecutionPlan['steps'],
	acceptanceId: string,
	reviewed: boolean,
	passed: boolean
) {
	const { fix } = feedback;
	if (!fix) return 'open';
	const step = steps.find((s) => s.id === fix.stepId && s.acceptanceIds?.includes(acceptanceId));
	if (fix.fixId ? !fixes?.some((f) => f.id === fix.fixId && f.sha) : step?.status !== 'committed') return 'coding';
	if (!reviewed) return 'review';
	return passed ? 'passed' : 'verify';
}

function feedbackAllowed({ p, pending, dispatched, steps, complete, receipts }: Activity, feedbackEnabled: boolean) {
	return !!(
		feedbackEnabled &&
		!receipts.recordedOnly &&
		p.portable &&
		!pending &&
		!dispatched &&
		steps.length &&
		complete &&
		['coding', 'failed', 'pr_ready', 'verifying', 'plan_approved'].includes(p.status)
	);
}
export function acceptanceDetails(task: Activity, feedbackEnabled: boolean) {
	const {
		trace,
		plan,
		steps,
		receipts: { review, verification },
		feedback,
	} = task;
	if (!trace || !plan) return { matrix: [], acceptance: null };
	const eligible = feedbackAllowed(task, feedbackEnabled);
	const matrix = (acceptanceMapping(plan) ?? []).map((c) => {
		const branch = review?.acceptance?.find((a) => a.id === c.id);
		const final = review?.verdict === 'pass' ? verification?.acceptance?.find((a) => a.id === c.id) : undefined;
		const attemptId = final ? verification?.attemptId : branch ? review?.attemptId : undefined;
		const canFeedback = eligible && !!attemptId;
		const scope = canFeedback ? repairFiles(plan, c.id) : [];
		return {
			...c,
			review: branch,
			verification: final,
			attemptId,
			canFeedback,
			repairFiles: scope,
			feedback: feedback
				.filter((f) => f.acceptanceId === c.id)
				.map((f) => {
					return {
						id: f.request.requestId,
						reason: f.reason,
						author: f.author,
						at: f.at,
						attemptId: f.attemptId,
						stepId: f.fix?.stepId,
						fixId: f.fix?.fixId,
						canFix: canFeedback && !f.fix && scope.length > 0,
						state: feedbackState(
							f,
							task.p.fixes,
							steps,
							c.id,
							branch?.status === 'covered' && review?.verdict === 'pass',
							final?.status === 'passed'
						),
					};
				}),
		};
	});
	const count = (status: string) => matrix.filter((c) => c.verification?.status === status).length;
	const acceptance = matrix.length
		? {
				total: matrix.length,
				passed: count('passed'),
				failed: count('failed'),
				blocked: count('blocked'),
				notCovered: count('not-covered'),
			}
		: null;

	return { matrix, acceptance };
}
