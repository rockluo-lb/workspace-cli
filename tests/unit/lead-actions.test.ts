import { Command } from 'commander';
import fs from 'fs-extra';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerDecisionCommand } from '../../src/cli/commands/decision.js';
import { output } from '../../src/cli/output.js';
import { guideResume, printAfterWrite, type QueryContext } from '../../src/cli/runtime.js';
import { createQueryApp } from '../../src/core/create-app.js';
import type { ResumeResult } from '../../src/core/shared/types.js';
import { createTempDir } from '../helpers/test-env.js';

const key = 'PJ-1';
const resume: ResumeResult = { jiraKey: key, status: 'planned', pendingSteps: [1], nextAction: 'next' };
beforeEach(() => {
	output.json = true;
});
afterEach(() => {
	output.json = false;
	output.records = [];
	output.lead = undefined;
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

it.each([
	['base', 'ASK_USER'],
	['ask', 'ASK_USER'],
	['wait', 'WAIT_WORKER'],
	['retry', 'RECOVER'],
	['recover', 'RECOVER'],
	['fix', 'FIX'],
	['revise', 'CONTINUE'],
	['commit', 'CONTINUE'],
] as const)('routes %s to %s with the corresponding user interaction flag', (actionKind, state) => {
	guideResume({ ...resume, actionKind });
	expect(output.lead).toMatchObject({ state, requiresUser: state === 'ASK_USER', action: 'next' });
});
it('preserves worker ownership on resume and requests a fresh session after cancellation', () => {
	const worker = { owner: 'business:email', sessionId: 'old', action: 'RESUME' as const };
	guideResume({ ...resume, devSession: worker });
	expect(output.lead).toMatchObject({ state: 'RESUME_WORKER', worker });
	guideResume({ ...resume, devSession: { ...worker, action: 'REPLACE' } });
	expect(output.lead).toMatchObject({ state: 'CREATE_WORKER', worker: { action: 'REPLACE' } });
	guideResume({ ...resume, worker: { owner: 'reviewer', sessionId: 'r', action: 'RESUME' } });
	expect(output.lead).toMatchObject({ state: 'RESUME_WORKER', worker: { sessionId: 'r' } });
});
async function setup(combined: boolean | 'architecture' = false) {
	const dir = await createTempDir('lead-');
	vi.stubEnv('VIBE_STATE_ROOT', dir);
	const app = await createQueryApp(dir);
	const { taskStore } = app;
	await taskStore.saveIssue(key, { key, summary: 'Edit', links: [], labels: [], acceptanceCriteria: ['Save'] });
	await taskStore.saveProgress(key, {
		jiraKey: key,
		status: 'planned',
		branch: 'feat',
		commits: [],
		sensitiveRequirements: combined === 'architecture' ? [] : ['Permission change'],
		human: combined ? { escalation: ['Confirm shared API'] } : undefined,
	});
	await taskStore.savePlan(key, {
		jiraKey: key,
		branch: 'feat',
		steps: [],
		summary: 'Edit',
		assumptions: [],
		risks: [],
	});
	const run = async (...args: string[]) => {
		const cli = new Command();
		registerDecisionCommand(
			cli,
			async () => app,
			async () => app
		);
		await cli.parseAsync(['decision', key, ...args], { from: 'user' });
	};
	await run();
	const data = output.records.find((r) => r.title === 'Human decision')?.value as {
		approvalId: string;
		question: { options: string[] };
	};
	expect(output.lead?.state).toBe('ASK_USER');
	return { dir, app, run, ...data };
}
let fixture: Awaited<ReturnType<typeof setup>> | undefined;
afterEach(async () => {
	if (fixture) await fs.remove(fixture.dir);
	fixture = undefined;
});
it('rejects stale IDs, refusals and generic continuation without saving a receipt', async () => {
	fixture = await setup();
	const { app, run, approvalId } = fixture;
	await expect(run('--approve', 'D-obsolete', '--reply', '同意')).rejects.toMatchObject({ code: 'DECISION_EXPIRED' });
	for (const reply of [
		'继续',
		'需要调整',
		'同意本次架构方案',
		'不同意。',
		'暂不同意，先改需求',
		'请先暂停',
		'同意吗？',
		'同意，但先调整权限',
	]) {
		await expect(run('--approve', approvalId, '--reply', reply)).rejects.toMatchObject({
			code: 'PLAN_NOT_APPROVED',
		});
		expect((await app.taskStore.loadProgress(key))?.human?.approvals).toBeUndefined();
	}
});
it.each(['同意本次需求范围', '我同意，继续。', 'Approved!'])(
	'keeps the exact explicit single-stage reply %s',
	async (answer) => {
		fixture = await setup();
		const { app, run, approvalId } = fixture;
		await run('--approve', approvalId, '--reply', answer);
		expect((await app.taskStore.loadProgress(key))?.human?.approvals?.map((a) => a.value.reason)).toEqual([answer]);
	}
);
it('requires both scopes for combined consent, records the exact answer once and refuses replay', async () => {
	fixture = await setup(true);
	const { app, run, approvalId, question } = fixture;
	const answer = question.options[0]!;
	await expect(run('--approve', approvalId, '--reply', '同意本次需求范围')).rejects.toMatchObject({
		code: 'PLAN_NOT_APPROVED',
	});
	await run('--approve', approvalId, '--reply', answer);
	expect((await app.taskStore.loadProgress(key))?.human?.approvals?.map((a) => a.value.reason)).toEqual([
		answer,
		answer,
	]);
	await expect(run('--approve', approvalId, '--reply', answer)).rejects.toMatchObject({ code: 'DECISION_EXPIRED' });
});
it('retains a successful write on guidance failure and requests only resume', async () => {
	fixture = await setup();
	const app: QueryContext = fixture.app;
	vi.spyOn(app.orchestrator, 'resumeTask').mockRejectedValue(new Error('interrupted'));
	await printAfterWrite(app, key, 'Accept Result', { accepted: true });
	expect(output.records.at(-1)?.value).toEqual({ accepted: true, nextAction: 'vibe resume PJ-1' });
	expect(output.lead?.state).toBe('RECOVER');
});

it('offers an executable architecture option without asking the host to paraphrase it', async () => {
	fixture = await setup('architecture');
	const { question, run, approvalId, app } = fixture;
	expect(output.lead?.instruction).toContain('question.options verbatim');
	expect(question.options[0]).toBe('同意本次架构方案');
	await run('--approve', approvalId, '--reply', question.options[0]!);
	expect((await app.taskStore.loadProgress(key))?.human?.approvals?.map((a) => a.value.reason)).toEqual([
		question.options[0],
	]);
});
