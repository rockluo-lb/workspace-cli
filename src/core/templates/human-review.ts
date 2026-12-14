import type { Signal } from '../routing/profile.js';
import type { PRBuildInput } from '../shared/types.js';

const suggestions: Record<Signal, string> = {
	permissionChange: 'Check authorization at the write boundary and try a denied role.',
	dataMutation: 'Check retries, duplicate submission and recovery after a failed write.',
	sharedComponent: 'Inspect callers outside this task for changes in defaults and events.',
	apiContractChange: 'Check request and response compatibility with existing clients.',
	crossRepository: 'Confirm rollout order and compatibility across repositories.',
	uiChange: 'Compare loading, empty and error states with the intended interaction.',
};

/** Delivery guidance only. These items never change the workflow verdict. */
export function humanReviewItems({
	plan,
	progress,
	acceptance,
}: Pick<PRBuildInput, 'plan' | 'progress' | 'acceptance'>) {
	const items = new Set<string>();
	for (const signal of progress.classification?.signals ?? []) items.add(suggestions[signal]);
	for (const impact of plan.sharedImpacts ?? [])
		items.add(`Check ${impact.interface} in ${impact.affectedCallers.join(', ')} against ${impact.compatibility}`);
	for (const outcome of acceptance ?? []) {
		if (outcome.evidence?.length && outcome.evidence.every((e) => e.kind === 'static'))
			items.add(`Exercise ${outcome.id} at runtime. Recorded evidence is static only.`);
	}
	for (const risk of plan.risks) items.add('Revisit the plan risk: ' + risk);
	const files = [...new Set(plan.steps.flatMap((step) => step.expectedFiles))];
	if (files.length)
		items.add(
			`Inspect boundary cases in the planned scope: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ' …' : ''}`
		);
	if (!items.size) items.add('Compare the final diff with ' + plan.summary);
	return [...items];
}
