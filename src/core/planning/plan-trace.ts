import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../shared/errors.js';
import type { ExecutionPlan, PlanTraceMetadata, RequirementRevision } from '../shared/types.js';

export function activeRequirements(revisions: RequirementRevision[] = []) {
	const superseded = new Set(revisions.map(({ supersedes }) => supersedes));
	return revisions.filter(({ id }) => !superseded.has(id));
}

function appendRecords<T extends { id: string }>(previous: T[] = [], incoming: T[] = []) {
	if (new Set(incoming.map(({ id }) => id)).size !== incoming.length)
		throw new AppError('PLAN_INVALID', 'The same trace record ID appears more than once');
	const records = new Map(previous.map((record) => [record.id, record]));
	for (const record of incoming) {
		const existing = records.get(record.id);
		if (existing && !isDeepStrictEqual(existing, record))
			throw new AppError('PLAN_INVALID', `Trace record ${record.id} is immutable; add a new record and ID`);
		if (!existing) records.set(record.id, record);
	}
	return records.size ? [...records.values()] : undefined;
}

export function mergePlanTrace(plan: ExecutionPlan, incoming: PlanTraceMetadata, previous?: ExecutionPlan) {
	const requirementRevisions = appendRecords(previous?.requirementRevisions, incoming.requirementRevisions);
	const sharedImpacts = appendRecords(previous?.sharedImpacts, incoming.sharedImpacts);
	if (requirementRevisions) plan.requirementRevisions = requirementRevisions;
	if (sharedImpacts) plan.sharedImpacts = sharedImpacts;
	validatePlanTrace(plan);
}

export function validatePlanTrace(plan: ExecutionPlan) {
	const { requirementRevisions = [], sharedImpacts = [] } = plan;
	const records = [...requirementRevisions, ...sharedImpacts];
	if (records.length === 0) return;
	if (!plan.acceptanceCriteria)
		throw new AppError('PLAN_INVALID', 'Requirement revisions and shared impacts need a strict acceptance trace');
	const stepById = new Map(plan.steps.map((step) => [step.id, step]));
	const acceptanceIds = new Set(plan.acceptanceCriteria.map(({ id }) => id));
	const seen = new Set<string>();
	for (const record of records) {
		if (seen.has(record.id)) throw new AppError('PLAN_INVALID', `Duplicate trace ID ${record.id}`);
		seen.add(record.id);
		const scope = new Set(record.stepIds);
		if (scope.size !== record.stepIds.length || new Set(record.acceptanceIds).size !== record.acceptanceIds.length)
			throw new AppError('PLAN_INVALID', `Trace record ${record.id} repeats a step or acceptance ID`);
		if ([...scope].some((id) => !stepById.has(id)))
			throw new AppError('PLAN_INVALID', `Trace record ${record.id} refers to an unknown step`);
		for (const acceptanceId of record.acceptanceIds) {
			if (!acceptanceIds.has(acceptanceId))
				throw new AppError(
					'PLAN_INVALID',
					`Trace record ${record.id} refers to unknown criterion ${acceptanceId}`
				);
			if (![...scope].some((id) => stepById.get(id)?.acceptanceIds?.includes(acceptanceId)))
				throw new AppError(
					'PLAN_INVALID',
					`Trace record ${record.id} must link ${acceptanceId} to an owning step`
				);
		}
	}

	const active = new Map<string, RequirementRevision>();
	for (const revision of requirementRevisions) {
		if (revision.supersedes) {
			const prior = active.get(revision.supersedes);
			if (!prior)
				throw new AppError('PLAN_INVALID', `Revision ${revision.id} must supersede an earlier active revision`);
			if (prior.acceptanceIds.some((id) => !revision.acceptanceIds.includes(id)))
				throw new AppError(
					'PLAN_INVALID',
					`Revision ${revision.id} must address each criterion from ${prior.id}`
				);
			active.delete(prior.id);
		}
		active.set(revision.id, revision);
	}
}

export function renderPlanTrace(plan: PlanTraceMetadata, includeHistory = false) {
	const active = activeRequirements(plan.requirementRevisions);
	const activeIds = new Set(active.map(({ id }) => id));
	const revisions = includeHistory ? (plan.requirementRevisions ?? []) : active;
	const impacts = plan.sharedImpacts ?? [];
	const revisionSection = revisions.length
		? [
				'## Requirement revisions',
				'',
				...revisions.flatMap((revision) => [
					`- **${revision.id}** (${activeIds.has(revision.id) ? 'active' : 'superseded'})${revision.supersedes ? ` supersedes **${revision.supersedes}**` : ''} — ${revision.decision}`,
					`  - Source ${revision.source}`,
					`  - Rationale ${revision.rationale}`,
					`  - ${revision.acceptanceIds.join(', ')} · steps ${revision.stepIds.join(', ')}`,
				]),
			]
		: [];
	const impactSection = impacts.length
		? [
				'## Shared interface impacts',
				'',
				...impacts.flatMap((impact) => [
					`- **${impact.id}** ${impact.interface} · owner ${impact.owner}`,
					`  - Affected callers ${impact.affectedCallers.join(', ')}`,
					`  - Compatibility ${impact.compatibility}`,
					`  - Checks ${impact.checks.join(', ')}`,
					`  - Rollback ${impact.rollback}`,
					`  - ${impact.acceptanceIds.join(', ')} · steps ${impact.stepIds.join(', ')}`,
				]),
			]
		: [];
	return [revisionSection.join('\n'), impactSection.join('\n')].filter(Boolean).join('\n\n');
}
