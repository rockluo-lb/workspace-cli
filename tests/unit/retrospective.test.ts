import { expect, it } from 'vitest';
import type { RoleResult } from '../../src/core/contracts/role-result-schema.js';
import { approvedForBrief, mergeLessons } from '../../src/core/memory/lessons.js';
import { corrections, findingCandidates, retrospective } from '../../src/core/memory/retrospective.js';

const finding = (jiraKey: string, attemptId: string): RoleResult => ({
	contractVersion: '1.0.0',
	jiraKey,
	attemptId,
	runId: 'run',
	sessionId: 'reviewer',
	briefHash: 'hash',
	reportPath: 'report',
	openQuestions: [],
	role: 'plan-review',
	verdict: 'fail',
	findings: [{ id: 'F1', problem: 'Missing caller check', suggestedChange: 'List affected callers' }],
});
const initial = mergeLessons(
	[],
	'PJ-1',
	findingCandidates([finding('PJ-1', 'a'), finding('PJ-1', 'b')], 'here')
).lessons;
it('counts distinct tasks, isolates workspaces and skips rejected problems', () => {
	expect(corrections(initial, 'here', 'PJ-1')).toEqual([]);
	const other = mergeLessons(initial, 'PJ-2', findingCandidates([finding('PJ-2', 'c')], 'there')).lessons;
	expect(new Set(other.map((l) => l.id)).size).toBe(2);
	expect(corrections(other, 'here', 'PJ-1')).toEqual([]);
	const again = mergeLessons(initial, 'PJ-2', findingCandidates([finding('PJ-2', 'c')], 'here')).lessons;
	expect(corrections(again, 'here', 'PJ-2')[0]?.tasks).toEqual(['PJ-1', 'PJ-2']);
	expect(
		corrections(
			again.map((l) => ({ ...l, status: 'rejected' })),
			'here',
			'PJ-2'
		)
	).toEqual([]);
	expect(approvedForBrief(again, 'here')).toEqual([]);
	expect(
		approvedForBrief(
			again.map((l) => ({ ...l, status: 'approved' })),
			'here'
		)[0]?.text
	).toContain('List affected callers');
});
it('previews corrections without storing them and ignores superseded runs', () => {
	const task = { jiraKey: 'PJ-2', branch: 'feat' };
	const current = finding('PJ-2', 'c');
	const retro = retrospective(
		{
			...task,
			status: 'failed',
			commits: [],
			completedSteps: [],
			portable: { runId: 'run', baseSha: 'base', leadSessionId: 'lead' },
		},
		{ ...task, summary: 'task', risks: [], assumptions: [], steps: [] },
		[current, { ...current, runId: 'old' }],
		initial,
		'here'
	);
	expect(retro.counts.planReviews).toBe(1);
	expect(retro.suggestions).toHaveLength(1);
	expect(initial[0]?.evidence).toHaveLength(2);
});
