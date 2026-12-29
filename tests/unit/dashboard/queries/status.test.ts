import { expect, it, vi } from 'vitest';
import { acceptanceDetails } from '../../../../src/application/queries/acceptance.js';
import { taskGuidance, taskStatus } from '../../../../src/application/queries/status.js';
import { acceptedTask } from '../helpers/acceptance.js';

it('requires complete acceptance and idle dispatch before showing ready for delivery', async () => {
	const { task, portable } = await acceptedTask();
	task.p.status = 'pr_ready';
	const idle = vi.spyOn(portable, 'ensureIdle').mockResolvedValue(undefined);
	const status = () => taskStatus(portable, task, acceptanceDetails(task, true).acceptance);
	expect((await status()).displayStatus).toBe('Ready');
	idle.mockRejectedValueOnce(Error('active dispatch'));
	expect((await status()).displayStatus).toBe('Blocked');
	const verification = task.receipts.verification!;
	verification.acceptance![1]!.status = 'blocked';
	expect(acceptanceDetails(task, true).acceptance).toEqual({
		total: 2,
		passed: 1,
		blocked: 1,
		failed: 0,
		notCovered: 0,
	});
	expect((await status()).displayStatus).toBe('Blocked');
	verification.acceptance![1]!.status = 'passed';
	task.receipts.review = undefined;
	expect((await status()).displayStatus).toBe('Blocked');
});

it('preserves accepted evidence while directing stale checks back to verification', async () => {
	const { task, orchestrator, portable } = await acceptedTask();
	task.p.status = 'pr_ready';
	vi.spyOn(portable, 'ensureIdle').mockResolvedValue(undefined);
	const current = vi.spyOn(portable, 'verificationCurrent').mockResolvedValue(false);
	const guidance = () => taskGuidance(orchestrator, task, acceptanceDetails(task, true).acceptance, [], false);
	expect(await guidance()).toMatchObject({ displayStatus: 'Ready', actionKind: 'verify' });
	current.mockRejectedValueOnce(Error('config'));
	expect(await guidance()).toMatchObject({ displayStatus: 'Ready', actionKind: 'recover' });
	current.mockResolvedValue(true);
	expect(await guidance()).toMatchObject({ displayStatus: 'Ready', actionKind: 'pr' });
});
