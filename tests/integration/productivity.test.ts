import fs from 'fs-extra';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/core/create-app.js';
import { resolveWorkspaceStateDir } from '../../src/core/shared/state-paths.js';
import { createTempDir, initGitRepo, useTempStateRoot } from '../helpers/test-env.js';

async function setup(key: string, stateBaseDir: string) {
	const rootDir = await createTempDir('vibe-productivity-');
	const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
	await initGitRepo(rootDir);
	await fs.ensureDir(stateRoot);
	await fs.writeJson(path.join(stateRoot, 'config.json'), {
		verify: { stepCommands: [], taskCommands: ['node -e "process.exit(0)"'] },
	});
	const app = await createApp(rootDir);
	await app.orchestrator.startTask(key);
	await app.orchestrator.generatePlan(key);
	return { app, stateRoot };
}

describe('productivity ledger', () => {
	afterEach(() => {
		delete process.env.VIBE_STATE_ROOT;
	});

	it('keeps the original estimate, requires variance reasons and reports complete data', async () => {
		const { app, stateRoot } = await setup('CRMCN-501', await useTempStateRoot());
		const ledger = app.orchestrator.productivity;

		const first = await ledger.estimate('CRMCN-501', {
			role: 'dev',
			withoutAiHours: 16,
			withAiHours: 8,
			confidence: 'medium',
			assumptions: ['Design is final'],
		});
		expect(first.estimate.beforeImplementation).toBe(true);
		expect(first.estimatedSavingHours).toBe(8);
		await expect(
			ledger.estimate('CRMCN-501', {
				role: 'dev',
				withoutAiHours: 20,
				withAiHours: 10,
				confidence: 'low',
				assumptions: [],
			})
		).rejects.toThrow(/kept as recorded/);
		await expect(
			ledger.estimate('CRMCN-501', {
				role: 'dev',
				withoutAiHours: 20,
				withAiHours: 10,
				confidence: 'low',
				assumptions: [],
				revise: true,
			})
		).rejects.toThrow(/--reason/);
		await ledger.estimate('CRMCN-501', {
			role: 'dev',
			withoutAiHours: 20,
			withAiHours: 10,
			confidence: 'low',
			assumptions: [],
			revise: true,
			reason: 'Sibling page added to scope',
		});

		await app.orchestrator.reviewPlan('CRMCN-501');
		await expect(
			ledger.close('CRMCN-501', { role: 'dev', hours: 18, varianceReasons: [], skills: [] })
		).rejects.toThrow(/--variance/);
		await expect(
			ledger.close('CRMCN-501', { role: 'dev', hours: 18, varianceReasons: ['other'], skills: [] })
		).rejects.toThrow(/--note/);
		const closed = await ledger.close('CRMCN-501', {
			role: 'dev',
			hours: 18,
			varianceReasons: ['legacy-code', 'rework-defects'],
			skills: ['staff-migration'],
			agentMinutes: 90,
		});

		const record = closed.record;
		expect(record.closed).toBe(true);
		expect(record.dataCompleteness).toBe('complete');
		expect(record.eligibleForSavingRate).toBe(true);
		expect(record.skillsUsed).toEqual(['staff-migration', 'vibe-workflow']);
		expect(record.agentExecution).toEqual({ hours: 1.5, source: 'declared' });
		const dev = record.roles.find((role) => role.role === 'dev');
		expect(dev?.original?.withAiHours).toBe(8);
		expect(dev?.latest?.withAiHours).toBe(10);
		expect(dev?.revisions).toBe(1);
		expect(dev?.varianceVsAiEstimateHours).toBe(8);
		expect(record.rework.planReviewRounds).toBe(1);
		expect(record.phases.map((phase) => phase.phase)).toHaveLength(4);

		const csv = await fs.readFile(closed.csvPath, 'utf8');
		expect(csv.split('\n')[0]).toContain('Jira Issue Key,Phase / Activity,Owner / Role');
		expect(csv).toContain('CRMCN-501,Task total,dev,20,10,18,agent-led');
		expect(closed.jsonPath).toBe(path.join(stateRoot, 'tasks/CRMCN-501/reports/productivity-record.json'));
	});

	it('marks partial data, late estimates and rework, and combines tasks in one report', async () => {
		const { app } = await setup('CRMCN-502', await useTempStateRoot());
		const ledger = app.orchestrator.productivity;
		const plan = await app.taskStore.loadPlan('CRMCN-502');
		const progress = await app.taskStore.loadProgress('CRMCN-502');
		if (!plan || !progress) throw new Error('missing state');
		plan.steps = plan.steps.map((step) => ({ ...step, status: 'committed' as const }));
		await app.taskStore.savePlan('CRMCN-502', plan);
		await app.taskStore.saveProgress('CRMCN-502', {
			...progress,
			status: 'coding',
			commits: [{ step: 1, sha: 'abc', message: 'feat(CRMCN-502): x' }],
		});
		await app.orchestrator.addFixStep('CRMCN-502', 'restore lint', ['README.md']);

		const late = await ledger.estimate('CRMCN-502', {
			role: 'dev',
			withoutAiHours: 6,
			withAiHours: 4,
			confidence: 'high',
			assumptions: [],
		});
		expect(late.estimate.beforeImplementation).toBe(false);
		expect(late.warning).toMatch(/saving rates/);
		await ledger.estimate('CRMCN-502', {
			role: 'qa',
			withoutAiHours: 4,
			withAiHours: 3,
			confidence: 'medium',
			assumptions: [],
		});
		const closed = await ledger.close('CRMCN-502', { role: 'dev', hours: null, varianceReasons: [], skills: [] });
		expect(closed.record.dataCompleteness).toBe('partial');
		expect(closed.record.eligibleForSavingRate).toBe(false);
		expect(closed.record.rework.followUpSteps).toBe(1);
		expect(closed.record.agentExecution).toEqual({ hours: null, source: 'none' });

		const all = await ledger.reportAll();
		expect(all).toMatchObject({ tasks: 1, partial: 1, complete: 0, eligibleForSavingRate: 0 });
		expect(await fs.readFile(all.csvPath, 'utf8')).toContain('CRMCN-502,Task total,qa,4,3,N/A');
	});
});
