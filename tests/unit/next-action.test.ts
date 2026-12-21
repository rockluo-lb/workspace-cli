import { expect, it, vi } from 'vitest';
import { canStartCoding, chooseAction, waitAction, type WorkerRole } from '../../src/core/portable/next-action.js';
import { AppError } from '../../src/core/shared/errors.js';
import type { ExecutionPlan, PlanStep, ProgressState } from '../../src/core/shared/types.js';

const key = 'PJ-1';
const progress: ProgressState = {
	jiraKey: key,
	status: 'coding',
	branch: 'feat',
	commits: [],
	completedSteps: [],
	currentStep: 2,
};
const step: PlanStep = {
	id: 2,
	status: 'pending',
	title: 'Edit',
	description: 'Edit',
	expectedFiles: ['a'],
	commitMessage: 'edit',
	verifyCommands: [],
};
const plan: ExecutionPlan = {
	jiraKey: key,
	branch: 'feat',
	summary: 'edit',
	steps: [step],
	risks: [],
	assumptions: [],
};
const complete: ExecutionPlan = { ...plan, steps: [{ ...step, status: 'committed' }] };
const session = { owner: 'business', action: 'RESUME' as const, sessionId: 'worker' };
const failed = { evidence: 'receipt.json', questions: [], blocked: false };
type Evidence = Parameters<typeof chooseAction>[3];
function source() {
	return {
		check: vi.fn<Evidence['check']>().mockResolvedValue(undefined),
		failure: vi.fn<Evidence['failure']>().mockResolvedValue(undefined),
		takeover: vi.fn<Evidence['takeover']>().mockResolvedValue(undefined),
		devSession: vi.fn<Evidence['devSession']>().mockResolvedValue(session),
	};
}
it('waits for the active worker using the correct result command', () => {
	for (const role of ['coding', 'plan-review', 'branch-review', 'verify'] as const) {
		const action = waitAction(key, 'active', role);
		expect(action.actionKind).toBe('wait');
		expect(action.nextAction).toContain('Wait for active');
		expect(action.nextAction).toContain(role === 'coding' ? 'vibe finish PJ-1' : 'vibe result PJ-1');
	}
});
it('prefers the current open step and skips future gates', async () => {
	const data = source();
	const steps = [{ ...step, id: 1 }, step];
	expect(await chooseAction(progress, { ...plan, steps }, true, data)).toEqual({
		actionKind: 'coding',
		nextAction: 'vibe dispatch PJ-1 --role coding --step 2 --session <worker-id>',
		devSession: session,
	});
	expect(data.check.mock.calls.map(([role]) => role)).toEqual(['plan-review']);
	expect(data.failure).toHaveBeenCalledWith('coding', 2);
	expect(data.devSession).toHaveBeenCalledWith(step);
	expect(data.takeover).not.toHaveBeenCalled();
	const fallback = await chooseAction(progress, { ...plan, steps: [steps[0]!, ...complete.steps] }, true, data);
	expect(fallback.nextAction).toContain('--step 1');
});
it('only retries the current failed step following a task failure', async () => {
	const p = { ...progress, status: 'failed' as const };
	const failedStep = { ...step, status: 'failed' as const };
	const retry = { ...plan, steps: [failedStep] };
	expect(canStartCoding(p, retry, 2)).toBe(true);
	expect(canStartCoding(p, retry, 1)).toBe(false);
	expect(canStartCoding(p, plan, 2)).toBe(false);
	expect(canStartCoding({ ...p, status: 'plan_approved' }, plan, 2)).toBe(true);
	const data = source();
	expect((await chooseAction(p, plan, true, data)).actionKind).toBe('review');
	expect(data.devSession).not.toHaveBeenCalled();
});
it.each([
	['plan-review', 'PLAN_NOT_APPROVED', 'revise'],
	['branch-review', 'CODE_REVIEW_NOT_PASSED', 'fix'],
	['verify', 'TASK_NOT_VERIFIED', 'fix'],
] as const)('distinguishes missing, failed and blocked %s results', async (role, code, action) => {
	const data = source();
	data.check.mockImplementation(async (r) => {
		if (r === role) throw new AppError(code, 'missing');
	});
	const next = () => chooseAction(progress, complete, true, data);
	expect((await next()).actionKind).toBe(role);
	data.failure.mockResolvedValue(failed);
	expect(await next()).toMatchObject({ actionKind: action, nextAction: expect.stringContaining(failed.evidence) });
	data.failure.mockResolvedValue({ ...failed, blocked: true });
	expect((await next()).actionKind).toBe('retry');
	data.failure.mockResolvedValue({ ...failed, blocked: true, questions: ['确认范围？'] });
	expect(await next()).toMatchObject({ actionKind: 'ask', nextAction: expect.stringContaining('确认范围？') });
	expect(data.check.mock.calls.at(-1)?.[0]).toBe(role);
	expect(data.devSession).not.toHaveBeenCalled();
});
it('resolves coding findings before creating another worker', async () => {
	const data = source();
	data.failure.mockResolvedValue(failed);
	expect((await chooseAction(progress, plan, true, data)).actionKind).toBe('recover');
	expect(data.devSession).not.toHaveBeenCalled();
});
it('checks the exact step before committing a dirty tree and only offers a validated takeover', async () => {
	const data = source();
	const next = () => chooseAction(progress, { ...plan, steps: [{ ...step, status: 'coded' }] }, false, data);
	expect(await next()).toEqual({ actionKind: 'commit', nextAction: 'vibe commit PJ-1 --step 2' });
	expect(data.check.mock.calls).toEqual([['coding', 2]]);
	expect(data.takeover).not.toHaveBeenCalled();
	data.check.mockRejectedValue(new AppError('STEP_NOT_CHECKED', 'missing'));
	expect((await next()).nextAction).not.toContain('--takeover');
	const prior = { id: 'attempt', dir: 'prior', step };
	data.takeover.mockResolvedValue(prior);
	expect(await next()).toMatchObject({
		actionKind: 'recover',
		nextAction: expect.stringContaining('--takeover attempt'),
	});
	data.takeover.mockResolvedValue({ ...prior, questions: ['确认修改？'] });
	expect(await next()).toMatchObject({ actionKind: 'ask', nextAction: expect.stringContaining('确认修改？') });
});
it.each(['pending', 'failed'] as const)('does not commit unchecked %s edits', async (status) => {
	const data = source();
	const result = await chooseAction(progress, { ...plan, steps: [{ ...step, status }] }, false, data);
	expect(result.actionKind).toBe('recover');
	expect(data.check).not.toHaveBeenCalled();
});
it('propagates unrelated errors instead of repeating review', async () => {
	for (const error of [
		new Error('io'),
		new AppError('BASE_BRANCH_CHANGED', 'mismatch'),
		new AppError('TASK_NOT_VERIFIED', 'wrong gate'),
	]) {
		const data = source();
		data.check.mockRejectedValue(error);
		await expect(chooseAction(progress, complete, true, data)).rejects.toBe(error);
		expect(data.failure).not.toHaveBeenCalled();
	}
});
it('requires ordered evidence and delivery status before suggesting a draft', async () => {
	const data = source();
	expect((await chooseAction(progress, complete, true, data)).actionKind).toBe('verify');
	const roles: WorkerRole[] = data.check.mock.calls.map(([role]) => role);
	expect(roles).toEqual(['plan-review', 'branch-review', 'verify']);
	expect(await chooseAction({ ...progress, status: 'pr_ready' }, complete, true, data)).toEqual({
		actionKind: 'pr',
		nextAction: 'vibe pr PJ-1',
	});
});
