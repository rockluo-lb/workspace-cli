import { expect, it } from 'vitest';
import { acceptanceDetails } from '../../../../src/application/queries/dashboard/acceptance.js';
import { acceptedTask } from '../helpers/acceptance.js';

const feedback = {
	request: { requestId: 'feedback', fingerprint: 'original' },
	runId: 'run1',
	acceptanceId: 'save',
	attemptId: 'verify',
	author: 'human',
	reason: '保存后状态未更新',
	at: '2026-01-01T00:00:00Z',
};
const fix = { request: { requestId: 'fix', fingerprint: 'repair' }, author: 'human', at: feedback.at };

it('only allows feedback on idle, complete work with a current receipt and mapped files', async () => {
	const { task } = await acceptedTask();
	task.feedback = [feedback];
	const save = (enabled = true) => acceptanceDetails(task, enabled).matrix[0]!;
	expect(save()).toMatchObject({
		canFeedback: true,
		repairFiles: ['page.ts'],
		attemptId: 'verify',
		feedback: [{ state: 'open', canFix: true }],
	});
	expect(save(false)).toMatchObject({ canFeedback: false, repairFiles: [], feedback: [{ canFix: false }] });
	task.dispatched = true;
	expect(save().canFeedback).toBe(false);
	task.dispatched = false;
	task.complete = false;
	expect(save().canFeedback).toBe(false);
	task.complete = true;
	task.receipts = { review: undefined, verification: undefined };
	expect(save().canFeedback).toBe(false);
});

it('tracks lightweight fixes through commit, review and per-criterion verification', async () => {
	const { task } = await acceptedTask();
	task.feedback = [{ ...feedback, fix: { ...fix, fixId: 'F1' } }];
	const state = () => acceptanceDetails(task, true).matrix[0]!.feedback[0]!.state;
	const localFix = { ...task.steps[0]!, id: 'F1', afterSteps: 1, createdAt: feedback.at, planHash: 'plan' };
	task.p.fixes = [localFix];
	expect(state()).toBe('coding');
	task.p.fixes = [{ ...localFix, sha: 'commit' }];
	const { review, verification } = task.receipts;
	task.receipts.review = undefined;
	expect(state()).toBe('review');
	expect(acceptanceDetails(task, true).acceptance?.passed).toBe(0);
	task.receipts.review = review;
	task.receipts.verification = undefined;
	expect(state()).toBe('verify');
	task.receipts.verification = verification;
	expect(state()).toBe('passed');
	task.feedback = [{ ...feedback, fix: { ...fix, stepId: 2 } }];
	expect(state()).toBe('coding');
	task.feedback = [{ ...feedback, fix: { ...fix, stepId: 1 } }];
	expect(state()).toBe('passed');
});
