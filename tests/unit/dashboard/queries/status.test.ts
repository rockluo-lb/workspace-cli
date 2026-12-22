import { expect, it, vi } from 'vitest';
import { acceptanceDetails } from '../../../../src/application/queries/dashboard/acceptance.js';
import { taskStatus } from '../../../../src/application/queries/dashboard/status.js';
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
