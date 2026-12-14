import { expect, it } from 'vitest';
import { renderSpec, resolveSpec } from '../../src/core/contracts/task-spec.js';
import { parsePlanDraft } from '../../src/core/planning/planner.js';
import { planVersion, sameSnapshot } from '../../src/core/portable/artifacts.js';
import type { ExecutionPlan } from '../../src/core/shared/types.js';

it('keeps legacy plans readable and validates scope fields', () => {
	const steps = [{ title: 'Edit' }];
	expect(parsePlanDraft({ steps }).spec).toBeUndefined();
	expect(() => parsePlanDraft({ steps, spec: { objective: 'Edit', outOfScope: [' '] } })).toThrow();
	expect(resolveSpec({ objective: ' Edit ' }).objective).toBe('Edit');
});

it('rejects blocking questions before review and keeps advisory questions visible', () => {
	const question = 'Keep old values?';
	expect(() => resolveSpec({ objective: 'Edit', openQuestions: [{ question, severity: 'blocking' }] })).toThrow(
		question
	);
	const spec = resolveSpec({
		objective: 'Edit',
		outOfScope: ['Create'],
		openQuestions: [{ question, severity: 'advisory' }],
	});
	expect(renderSpec(spec)).toContain(question);
	expect(renderSpec(spec)).toContain('Excluded: Create');
});

it('binds plan versions to requirements, impacts and checks but not execution status', () => {
	const step = {
		id: 1,
		title: 'Edit',
		description: 'edit',
		status: 'pending' as const,
		commitMessage: 'edit',
		expectedFiles: ['a'],
		verifyCommands: ['lint'],
	};
	const plan: ExecutionPlan = {
		jiraKey: 'PJ-1',
		branch: 'feat',
		summary: 'edit',
		steps: [step],
		assumptions: [],
		risks: [],
	};
	const version = planVersion(plan);
	expect(planVersion({ ...plan, steps: [{ ...step, status: 'verified' }] })).toBe(version);
	expect(planVersion({ ...plan, steps: [{ ...step, verifyCommands: ['build'] }] })).not.toBe(version);
	expect(planVersion({ ...plan, acceptanceCriteria: [{ id: 'ac', text: 'Save' }] })).not.toBe(version);
	expect(
		planVersion({
			...plan,
			sharedImpacts: [
				{
					id: 'a',
					stepIds: [1],
					acceptanceIds: ['ac'],
					interface: 'Form',
					owner: 'UI',
					affectedCallers: ['page'],
					compatibility: 'same',
					checks: ['lint'],
					rollback: 'restore',
				},
			],
		})
	).not.toBe(version);
});

it('invalidates a step check if any checked input or tracked content changes', () => {
	const check = { headSha: 'head', planHash: 'plan', clean: false, worktreeHash: 'tree' };
	expect(sameSnapshot(check, { ...check })).toBe(true);
	for (const field of ['headSha', 'planHash', 'worktreeHash', 'contextHash']) {
		expect(sameSnapshot(check, { ...check, [field]: 'different' })).toBe(false);
	}
});
