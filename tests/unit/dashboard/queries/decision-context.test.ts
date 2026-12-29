import fs from 'fs-extra';
import path from 'node:path';
import { expect, it } from 'vitest';
import { recordDecision } from '../../../../src/core/approval/decision.js';
import { dashboardFixture, key } from '../helpers/fixture.js';

it('projects only verified changes against the approved plan and falls back on missing evidence', async () => {
	const { project } = await dashboardFixture();
	const { queries, taskStore, dir } = await project('checkout', {
		portable: { runId: 'run1', leadSessionId: 'lead', baseSha: 'base' },
		human: { escalation: ['共享缓存'] },
	});
	const plan = (await taskStore.loadPlan(key))!;
	const step = {
		id: 1,
		title: '列表',
		description: '展示',
		status: 'pending' as const,
		expectedFiles: ['src/list/'],
		verifyCommands: ['lint'],
		commitMessage: 'list',
	};
	plan.steps = [step];
	plan.decisions = [{ question: '缓存', answer: '保留原接口', source: 'lead' }];
	await taskStore.savePlan(key, plan);
	const get = async () => (await queries.get(key)).task;
	const first = await get();
	expect(first.decisionContext).toMatchObject({ baseline: 'initial', recommendations: ['缓存 → 保留原接口'] });
	await recordDecision(taskStore, key, {
		kind: 'vibe-human-approval-v1',
		jiraKey: key,
		stage: 'architecture',
		digest: first.pendingDecision!.digest,
		approvedBy: 'human',
		reason: '同意',
	});
	expect((await get()).decisionContext).toBeUndefined();
	plan.steps.push({
		...step,
		id: 2,
		title: '新增翻译',
		origin: 'fix',
		expectedFiles: ['src/i18n.ts'],
		rationale: '复用翻译键 token=secret',
	});
	await taskStore.savePlan(key, plan);
	const next = await get();
	expect(next.decisionContext).toMatchObject({
		baseline: 'approved',
		changedSteps: [2],
		removedSteps: [],
		addedFiles: ['src/i18n.ts'],
		removedFiles: [],
		recommendations: ['复用翻译键 token=[redacted]'],
	});
	expect((await queries.projectTasks()).tasks[0]).not.toHaveProperty('decisionContext');
	delete plan.steps[1]!.rationale;
	plan.steps.shift();
	await taskStore.savePlan(key, plan);
	expect((await get()).decisionContext).toMatchObject({
		removedSteps: [1],
		removedFiles: ['src/list/'],
		recommendations: [],
	});
	const plans = path.join(dir, 'history/run1/plans');
	const [id] = await fs.readdir(plans);
	await fs.writeJson(path.join(plans, id!, 'plan.json'), plan);
	expect((await get()).decisionContext).toMatchObject({ baseline: 'unavailable', changedSteps: [], addedFiles: [] });
});
