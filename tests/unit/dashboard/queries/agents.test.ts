import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, it } from 'vitest';
import { groupAgents } from '../../../../src/contracts/task-activity.js';
import { base, coding } from '../../../helpers/role-brief.js';
import { dashboardFixture, key } from '../helpers/fixture.js';

async function fixture() {
	const { project } = await dashboardFixture();
	const { queries, dir } = await project('checkout', {
		status: 'coding',
		portable: { runId: base.runId, baseSha: 'base', leadSessionId: 'lead' },
	});
	let n = 0;
	async function dispatch(brief: object, sessionId: string, active = false, devAction?: string) {
		const attemptId = randomUUID();
		const folder = path.join(dir, 'attempts', attemptId);
		const dispatchedAt = new Date(Date.UTC(2026, 0, 1, 0, ++n)).toISOString();
		await fs.outputJson(path.join(folder, 'brief.json'), { ...base, ...brief, attemptId });
		await fs.writeJson(path.join(folder, 'dispatch.json'), { attemptId, dispatchedAt, sessionId, devAction });
		if (active) await fs.writeJson(path.join(dir, 'active-dispatch.json'), { attemptId });
		return { folder, attemptId, dispatchedAt };
	}
	return { dispatch, dir, get: async () => (await queries.get(key)).task };
}
const verify = { role: 'verify', step: null, commands: ['private-command'], acceptanceCriteria: ['排序'] };
it('groups both reviews, separates dev owners and exposes only run-scoped session references', async () => {
	const { dispatch, get } = await fixture();
	const steps = [coding().step];
	await dispatch({ role: 'plan-review', step: null, steps, planPath: 'plan' }, 'private-reviewer');
	await dispatch(coding('infra'), 'private-infra', false, 'CREATE');
	await dispatch(coding(), 'private-dev', false, 'REPLACE');
	await dispatch(coding(), 'private-dev', false, 'RESUME');
	await dispatch({ role: 'branch-review', step: null, steps, reviewBaseSha: 'base' }, 'private-reviewer');
	await dispatch(verify, 'private-verify', true);
	const task = await get();
	expect(JSON.stringify(task.attempts)).not.toContain('private-');
	expect(task.attempts.every((a) => a.sessionRef?.length === 8)).toBe(true);
	const groups = groupAgents(task.attempts);
	expect(groups.map((g) => g.owner)).toEqual(['verify', 'reviewer', 'business', 'infra']);
	expect(groups[1]?.attempts.map((a) => a.role)).toEqual(['branch-review', 'plan-review']);
	expect(groups[1]?.attempts[0]?.sessionRef).toBe(groups[1]?.attempts[1]?.sessionRef);
	expect(groups[2]?.attempts).toMatchObject([{ devAction: 'RESUME', objective: 'Edit' }, { devAction: 'REPLACE' }]);
	expect(groups[0]?.attempts[0]?.objective).toContain('1 项验收');
	expect(groupAgents([])).toEqual([]);
});
