import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, it } from 'vitest';
import { agentState, groupAgents } from '../../../../src/contracts/task-activity.js';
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

it('uses only nonempty progress from the active dispatch and never infers interruption from silence', async () => {
	const { dispatch, get, dir } = await fixture();
	const other = await dispatch(coding(), 'other');
	const { folder, dispatchedAt } = await dispatch(verify, 'worker', true);
	const record = path.join(folder, 'dispatch.json');
	await fs.rename(record, record + '.pending');
	await expect(get()).rejects.toThrow('Dispatch changing');
	await fs.rename(record + '.pending', record);
	const start = Date.parse(dispatchedAt);
	async function write(file: string, minutes: number, value = 'private-content') {
		await fs.outputFile(file, value);
		const at = new Date(start + minutes * 60000);
		await fs.utimes(file, at, at);
	}
	await write(path.join(other.folder, 'result-draft.json'), 6);
	await write(path.join(folder, 'result-template.json'), 7);
	await write(path.join(folder, 'result-draft.json'), 8, '');
	await write(path.join(folder, 'latest-check.json'), -1);
	const read = async () => (await get()).attempts[0]!;
	const initial = await read();
	expect(initial.activity).toBeUndefined();
	expect(agentState(initial, start)).toBe('assigned');
	await write(path.join(folder, 'latest-check.json'), 1);
	expect((await read()).activity?.kind).toBe('checks');
	await write(path.join(folder, 'screenshots/test.png'), 2);
	const working = await read();
	expect(working.activity?.kind).toBe('screenshot');
	expect(agentState(working, start + 11 * 60000)).toBe('running');
	expect(agentState(working, start + 12 * 60000)).toBe('quiet');
	expect((await read()).active).toBe(true);
	await write(path.join(folder, 'result-draft.json'), 13);
	const draft = await read();
	expect(agentState(draft, start + 14 * 60000)).toBe('waiting');
	expect(JSON.stringify(draft)).not.toContain('private-content');
	expect(agentState({ ...draft, active: false, verdict: 'pass' }, start + 20 * 60000)).toBe('pass');
	await fs.unlink(path.join(dir, 'active-dispatch.json'));
	await fs.writeJson(path.join(folder, 'cancelled.json'), {
		stoppedAt: new Date(start + 15 * 60000).toISOString(),
		reason: '额度中断 token=secret',
	});
	const stopped = await read();
	expect(agentState(stopped, start + 30 * 60000)).toBe('stopped');
	expect(stopped.notes[0]).toBe('额度中断 token=[redacted]');
});
