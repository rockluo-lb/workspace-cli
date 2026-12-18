import { expect, it } from 'vitest';
import { mergePlanTrace, renderPlanTrace, validatePlanTrace } from '../../src/core/planning/plan-trace.js';
import {
	acceptanceMapping,
	identifyCriteria,
	renderAcceptanceMapping,
	renderAcceptanceOutcomes,
	renderBranchReviewEvidence,
	repairFiles,
	validateAcceptancePlan,
	validateAcceptanceResult,
	validateBranchReviewEvidence,
} from '../../src/core/portable/acceptance.js';
import type { ExecutionPlan } from '../../src/core/shared/types.js';
const step = {
	id: 1,
	title: 'Edit',
	description: 'Edit',
	status: 'committed' as const,
	expectedFiles: ['a'],
	commitMessage: 'edit',
	verifyCommands: [],
	acceptanceIds: ['A'],
};
const plan: ExecutionPlan = {
	jiraKey: 'PJ-1',
	branch: 'feat',
	summary: 'edit',
	steps: [step],
	risks: [],
	assumptions: [],
	acceptanceCriteria: [{ id: 'A', text: 'Save' }],
};
const revision = { id: 'R1', source: 'user', rationale: 'scope', decision: 'Save', stepIds: [1], acceptanceIds: ['A'] };
const impact = {
	id: 'I1',
	interface: 'Form',
	owner: 'UI',
	affectedCallers: ['Page'],
	compatibility: 'unchanged',
	checks: ['lint'],
	rollback: 'restore',
	stepIds: [1],
	acceptanceIds: ['A'],
};
it('keeps immutable revision history and shows only active changes in acceptance mappings', () => {
	const previous = { ...plan, requirementRevisions: [revision] };
	const updated = { ...plan };
	const next = { ...revision, id: 'R2', supersedes: 'R1', decision: 'Save on submit' };
	mergePlanTrace(updated, { requirementRevisions: [revision, next], sharedImpacts: [impact] }, previous);
	expect(acceptanceMapping(updated)).toMatchObject([
		{ stepIds: [1], activeRequirements: [{ id: 'R2' }], sharedImpactIds: ['I1'] },
	]);
	expect(renderPlanTrace(updated, true)).toContain('superseded');
	expect(renderAcceptanceMapping(acceptanceMapping(updated)!)).toContain(next.decision);
	expect(() =>
		mergePlanTrace({ ...plan }, { requirementRevisions: [{ ...revision, decision: 'Overwrite' }] }, previous)
	).toThrow(/immutable/);
	expect(() => mergePlanTrace({ ...plan }, { requirementRevisions: [revision, revision] })).toThrow(/more than once/);
});
it.each([
	[{ stepIds: [1, 1] }, /repeats/],
	[{ acceptanceIds: ['X'] }, /unknown criterion/],
	[{ stepIds: [42] }, /unknown step/],
	[{ stepIds: [] }, /owning step/],
	[{ supersedes: 'missing' }, /earlier active/],
	[{ id: 'I1' }, /Duplicate/],
] satisfies [Partial<typeof revision & { supersedes: string }>, RegExp][])(
	'rejects invalid trace links %j',
	(patch, message) => {
		expect(() =>
			validatePlanTrace({ ...plan, sharedImpacts: [impact], requirementRevisions: [{ ...revision, ...patch }] })
		).toThrow(message);
	}
);
it('preserves IDs on reorder, deduplicates and requires complete criterion ownership', () => {
	const [a, b] = identifyCriteria(['Save', 'Cancel']);
	expect(identifyCriteria(['Cancel', 'Save', 'Save'])).toEqual([b, a]);
	validateAcceptancePlan(plan);
	for (const acceptanceIds of [[], ['A', 'A'], ['B']])
		expect(() => validateAcceptancePlan({ ...plan, steps: [{ ...step, acceptanceIds }] })).toThrow();
});
it('routes repairs only to committed, mapped, explicit paths', () => {
	const steps = [
		{
			...step,
			expectedFiles: [
				'b',
				'a',
				'b',
				'../x',
				'dir/.Git/config',
				'/tmp/file',
				'src/*',
				'a//b',
				' trailing ',
				'a:b',
			],
		},
		{ ...step, id: 2, expectedFiles: ['pending'], status: 'pending' as const },
	];
	expect(repairFiles({ ...plan, steps }, 'A')).toEqual(['a', 'b']);
	expect(repairFiles({ ...plan, steps }, 'B')).toEqual([]);
});
const base = {
	contractVersion: '1.0.0',
	runId: 'r',
	attemptId: 'a',
	jiraKey: 'PJ-1',
	sessionId: 's',
	briefHash: 'h',
	reportPath: 'report',
	openQuestions: [],
	verdict: 'pass',
} as const;
const evidence = [{ reference: 'view', observation: 'saved', kind: 'visual' as const }];
it('requires a complete set of outcomes with the requested evidence kind', () => {
	const verify = {
		...base,
		openQuestions: [],
		role: 'verify' as const,
		headSha: 'head',
		commands: [],
		missingCommands: [],
	};
	const criteria = [{ id: 'A', text: 'Save', verificationMethods: ['visual' as const] }];
	const passed = { id: 'A', status: 'passed' as const, evidence };
	validateAcceptanceResult({ ...verify, acceptance: [passed] }, criteria);
	for (const acceptance of [
		[],
		[passed, passed],
		[{ ...passed, id: 'B' }],
		[{ ...passed, evidence: [] }],
		[{ ...passed, evidence: [{ ...evidence[0]!, kind: 'static' as const }] }],
		[{ id: 'A', status: 'blocked' as const, reason: 'offline' }],
	])
		expect(() => validateAcceptanceResult({ ...verify, acceptance }, criteria)).toThrow();
	const rendered = renderAcceptanceOutcomes(acceptanceMapping(plan)!, [passed]);
	expect(rendered).toContain('[visual] view');
	expect(rendered).toContain('passed');
});
it('requires concrete branch findings and distinguishes missing from empty unreviewed scope', () => {
	const finding = {
		file: 'a',
		step: 1,
		problem: 'missing',
		suggestedChange: 'add',
		impact: 'loss',
		trigger: 'save',
		evidence,
	};
	const review = {
		...base,
		role: 'branch-review' as const,
		openQuestions: [],
		headSha: 'h',
		baseSha: 'b',
		checked: evidence,
		findings: [],
	};
	expect(() => validateBranchReviewEvidence(review)).toThrow(/unreviewed/);
	validateBranchReviewEvidence({ ...review, unreviewed: [] });
	const failed = { ...review, verdict: 'fail' as const, findings: [finding] };
	validateBranchReviewEvidence(failed);
	expect(renderBranchReviewEvidence(failed)).toContain('Impact: loss');
	expect(() => validateBranchReviewEvidence({ ...failed, findings: [{ ...finding, evidence: [] }] })).toThrow(
		/trigger/
	);
});
