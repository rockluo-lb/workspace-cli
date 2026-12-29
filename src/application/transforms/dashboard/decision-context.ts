import type { Task } from '../../../contracts/dashboard.js';
import type { ExecutionPlan, PlanStep } from '../../../core/shared/types.js';
import type { Activity } from '../../queries/activity.js';

function stepContent({ status: _status, ...step }: PlanStep) {
	return JSON.stringify(step);
}
function files(plan: ExecutionPlan) {
	return new Set(plan.steps.flatMap((s) => s.expectedFiles));
}

export function decisionContext({ pending, plan, p }: Activity, previous?: Activity['plan']): Task['decisionContext'] {
	if (!pending?.digest || !plan) return;
	const prior = new Map(previous?.steps.map((s) => [s.id, stepContent(s)]));
	const changed = previous ? plan.steps.filter((s) => prior.get(s.id) !== stepContent(s)) : [];
	const before = files(previous ?? plan);
	const after = files(plan);
	const reasons = (previous ? changed : plan.steps).flatMap((s) => (s.rationale ? [s.rationale] : []));
	return {
		baseline: previous ? 'approved' : p.human?.approvals?.length ? 'unavailable' : 'initial',
		changedSteps: changed.map((s) => s.id),
		removedSteps: [...prior.keys()].filter((id) => !plan.steps.some((s) => s.id === id)),
		addedFiles: [...after].filter((f) => !before.has(f)),
		removedFiles: [...before].filter((f) => !after.has(f)),
		recommendations: [
			...new Set(
				reasons.length
					? reasons
					: (plan.decisions ?? [])
							.filter(
								(d) =>
									d.source === 'lead' &&
									!previous?.decisions?.some(
										(old) => old.question === d.question && old.answer === d.answer
									)
							)
							.map((d) => d.question + ' → ' + d.answer)
			),
		],
		shared: plan.sharedImpacts ?? [],
	};
}
