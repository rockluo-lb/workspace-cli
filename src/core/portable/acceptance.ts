import type { RoleResult } from '../contracts/role-result-schema.js';
import { activeRequirements } from '../planning/plan-trace.js';
import { AppError } from '../shared/errors.js';
import type { AcceptanceCriterion, AcceptanceMapping, AcceptanceOutcome, ExecutionPlan } from '../shared/types.js';
import { hash } from './artifacts.js';

type AcceptanceRoleResult = Extract<RoleResult, { role: 'plan-review' | 'branch-review' | 'verify' }>;

export function identifyCriteria(criteria: string[]): AcceptanceCriterion[] {
	const ids = new Map<string, string>();
	for (const text of criteria) {
		const id = `AC-${hash(text).slice(0, 12)}`;
		const previous = ids.get(id);
		if (previous !== undefined && previous !== text) throw new Error('Acceptance criterion ID collision');
		ids.set(id, text);
	}
	return [...ids].map(([id, text]) => ({ id, text }));
}

export function acceptanceMapping(plan: ExecutionPlan): AcceptanceMapping[] | undefined {
	const current = activeRequirements(plan.requirementRevisions);
	return plan.acceptanceCriteria?.map((criterion) => {
		const revisions = current
			.filter((entry) => entry.acceptanceIds.includes(criterion.id))
			.map(({ id, decision, source }) => ({ id, decision, source }));
		const impactIds = plan.sharedImpacts
			?.filter((entry) => entry.acceptanceIds.includes(criterion.id))
			.map(({ id }) => id);
		return {
			...criterion,
			stepIds: plan.steps.filter((step) => step.acceptanceIds?.includes(criterion.id)).map((step) => step.id),
			...(revisions.length && { activeRequirements: revisions }),
			...(impactIds?.length && { sharedImpactIds: impactIds }),
		};
	});
}

export function validateAcceptanceIds(ids: string[], criteria: AcceptanceCriterion[], subject: string) {
	const knownIds = new Set(criteria.map(({ id }) => id));
	const unknown = ids.filter((id) => !knownIds.has(id));
	if (unknown.length > 0)
		throw new AppError('PLAN_INVALID', `${subject} has unknown acceptance IDs: ${unknown.join(', ')}`);
	if (new Set(ids).size !== ids.length) throw new AppError('PLAN_INVALID', `${subject} repeats acceptance IDs`);
}

export function validateAcceptancePlan(plan: ExecutionPlan) {
	if (!plan.acceptanceCriteria) throw new AppError('PLAN_INVALID', 'The plan needs acceptance criteria');
	for (const step of plan.steps)
		validateAcceptanceIds(step.acceptanceIds ?? [], plan.acceptanceCriteria, `Step ${step.id}`);
	const uncovered = acceptanceMapping(plan)!.filter(({ stepIds }) => stepIds.length === 0);
	if (uncovered.length > 0)
		throw new AppError(
			'PLAN_INVALID',
			`Map each acceptance criterion to at least one step: ${uncovered.map(({ id }) => id).join(', ')}`
		);
}

export function validateAcceptanceResult(result: AcceptanceRoleResult, criteria: AcceptanceCriterion[]) {
	const positive = result.role === 'verify' ? 'passed' : 'covered';
	const outcomes = result.acceptance ?? [];
	const errors: string[] = [];
	const ids = new Set(outcomes.map((o) => o.id));
	const missing = criteria.filter((c) => !ids.has(c.id)).map((c) => c.id);
	const unknown = [...ids].filter((id) => !criteria.some((c) => c.id === id));
	if (missing.length) errors.push('Missing acceptance IDs: ' + missing.join(', '));
	if (unknown.length) errors.push('Unknown acceptance IDs: ' + unknown.join(', '));
	if (missing.length || unknown.length || ids.size !== outcomes.length)
		errors.push('Return exactly one acceptance outcome for each criterion in the brief');
	for (const outcome of outcomes) {
		const methods = criteria.find((c) => c.id === outcome.id)?.verificationMethods;
		if (
			result.role === 'verify' &&
			outcome.status === 'passed' &&
			methods &&
			!outcome.evidence?.some((e) => e.kind && methods.includes(e.kind))
		)
			errors.push(outcome.id + ' requires evidence of kind ' + methods.join(' or '));
		if (outcome.status === positive && !outcome.evidence?.length)
			errors.push(`${outcome.id} requires acceptance evidence with a reference and observation`);
		if (outcome.status !== positive && !outcome.reason)
			errors.push(`${outcome.id} requires a reason for ${outcome.status}`);
	}
	if (result.verdict === 'pass' && outcomes.some(({ status }) => status !== positive))
		errors.push(`A passing ${result.role} requires every acceptance criterion to be ${positive}`);
	if (errors.length) throw new AppError('INVALID_RESULT', errors.join('\n'));
}

export function validateBranchReviewEvidence(result: Extract<RoleResult, { role: 'branch-review' }>) {
	for (const finding of result.findings) {
		if (!finding.trigger || !finding.impact || !finding.evidence?.length)
			throw new Error(
				`Branch finding ${finding.id ?? finding.file} requires a trigger, impact, and concrete evidence`
			);
	}
	if (result.verdict !== 'pass') return;
	if (!result.checked?.length || !result.unreviewed)
		throw new AppError(
			'INVALID_RESULT',
			'A passing branch review requires checked evidence and an explicit unreviewed scope list'
		);
	if (result.unreviewed.length)
		throw new AppError(
			'INVALID_RESULT',
			'A passing branch review cannot have unreviewed scope. Complete the assigned review or return blocked with the missing evidence.'
		);
}

function renderTraceLinks(criterion: AcceptanceMapping) {
	return [
		...(criterion.verificationMethods ? ['  - Verify with: ' + criterion.verificationMethods.join(' or ')] : []),
		...(criterion.activeRequirements ?? []).map(
			({ id, decision, source }) => `  - Active decision **${id}** — ${decision} (${source})`
		),
		...(criterion.sharedImpactIds?.length ? [`  - Shared impacts ${criterion.sharedImpactIds.join(', ')}`] : []),
	];
}

export function renderAcceptanceMapping(criteria: AcceptanceMapping[]) {
	return criteria
		.flatMap((criterion) => [
			`- **${criterion.id}** ${criterion.text} — ${criterion.stepIds.map((step) => `step ${step}`).join(', ')}`,
			...renderTraceLinks(criterion),
		])
		.join('\n');
}

export function renderAcceptanceOutcomes(criteria: AcceptanceMapping[], outcomes: AcceptanceOutcome[]) {
	const byId = new Map(outcomes.map((outcome) => [outcome.id, outcome]));
	return criteria
		.map((criterion) => {
			const { id, text, stepIds } = criterion;
			const item = byId.get(id);
			const detail = item?.reason ? [`  - ${item.reason}`] : [];
			for (const evidence of item?.evidence ?? [])
				detail.push(
					`  - ${evidence.kind ? '[' + evidence.kind + '] ' : ''}${evidence.reference} — ${evidence.observation}`
				);
			return [
				`- **${id} · ${item?.status ?? 'unreported'}** ${text} (${stepIds.map((step) => `step ${step}`).join(', ')})`,
				...renderTraceLinks(criterion),
				...detail,
			].join('\n');
		})
		.join('\n');
}

export function renderBranchReviewEvidence(result: Extract<RoleResult, { role: 'branch-review' }>) {
	const checked = result.checked?.map(({ reference, observation }) => `- ${reference} — ${observation}`).join('\n');
	const unreviewed = result.unreviewed?.map((item) => `- ${item}`).join('\n');
	const findings = result.findings
		.flatMap((finding) => [
			`### ${finding.id ?? finding.file} · ${finding.file}`,
			'',
			finding.problem,
			'',
			`- Trigger: ${finding.trigger}`,
			`- Impact: ${finding.impact}`,
			`- Suggested change: ${finding.suggestedChange}`,
			...(finding.evidence ?? []).map(({ reference, observation }) => `- ${reference} — ${observation}`),
			'',
		])
		.join('\n');
	return `# Branch review evidence\n\nDiff: \`${result.baseSha}..${result.headSha}\`\n\n## Checked\n\n${checked || 'None reported.'}\n\n## Unreviewed scope\n\n${unreviewed || (result.unreviewed ? 'None.' : 'None reported.')}\n\n## Findings\n\n${findings || 'None.'}\n`;
}

/** Only explicit paths already mapped to this criterion may enter a dashboard repair. */
export function repairFiles(plan: ExecutionPlan, acceptanceId: string) {
	const paths = plan.steps
		.filter((step) => step.status === 'committed' && step.acceptanceIds?.includes(acceptanceId))
		.flatMap((step) => step.expectedFiles);
	return [
		...new Set(
			paths.filter(
				(file) =>
					file === file.trim() &&
					!/[\\:*?[\]{}\p{Cc}\p{Cf}]/u.test(file) &&
					!file.split('/').some((part) => ['', '.', '..', '.git'].includes(part.toLowerCase()))
			)
		),
	].sort();
}
