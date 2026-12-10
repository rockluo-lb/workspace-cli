import fs from 'fs-extra';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/core/create-app.js';
import { rankCandidates } from '../../src/core/git/base-ref.js';
import { resolveWorkspaceStateDir } from '../../src/core/shared/state-paths.js';
import { createTempDir, initGitRepo, run, useTempStateRoot } from '../helpers/test-env.js';

async function repo(name: string, stateBaseDir: string) {
	const root = path.join(await createTempDir('vibe-group-'), name);
	await fs.ensureDir(root);
	await initGitRepo(root);
	const stateRoot = resolveWorkspaceStateDir(root, stateBaseDir);
	await fs.ensureDir(stateRoot);
	await fs.writeJson(path.join(stateRoot, 'config.json'), {
		verify: { stepCommands: [], taskCommands: ['node -e "process.exit(0)"'] },
	});
	return { root, app: await createApp(root) };
}

const draft = (decisions: Array<{ question: string; answer: string; source: 'user' | 'lead' }>) => ({
	steps: [{ title: 'Update copy', description: 'Update the copy', expectedFiles: ['README.md'] }],
	decisions,
});

describe('cross-repository task groups', () => {
	afterEach(() => {
		delete process.env.VIBE_STATE_ROOT;
	});

	it('ranks similar remote branches by shared name parts and ticket distance', () => {
		expect(
			rankCandidates('feat/CRMCN-13235', [
				'main',
				'feat/CRMCN-13219',
				'feat/CRMCN-9000',
				'epic/CRMCN-13219',
				'feat/PJ-1',
			])
		).toEqual(['epic/CRMCN-13219', 'feat/CRMCN-13219', 'feat/CRMCN-9000']);
	});

	it('cuts the task branch from a remote base and refuses a base deleted on the remote', async () => {
		const stateBaseDir = await useTempStateRoot();
		const { root, app } = await repo('widget', stateBaseDir);
		const remote = await createTempDir('vibe-remote-');
		run('git', ['init', '--bare', '-b', 'main'], remote);
		run('git', ['remote', 'add', 'origin', remote], root);
		run('git', ['push', '-q', 'origin', 'main'], root);
		for (const branch of ['feat/CRMCN-13219', 'feat/CRMCN-13235']) {
			run('git', ['checkout', '-q', '-b', branch, 'main'], root);
			await fs.appendFile(path.join(root, 'README.md'), `${branch}\n`);
			run('git', ['commit', '-qam', `chore: ${branch}`], root);
			run('git', ['push', '-q', 'origin', branch], root);
		}
		run('git', ['checkout', '-q', 'main'], root);
		run('git', ['branch', '-q', '-D', 'feat/CRMCN-13235'], root);
		// The remote branch is deleted, but the stale tracking ref origin/feat/CRMCN-13235 stays locally.
		run('git', ['branch', '-q', '-D', 'feat/CRMCN-13235'], remote);
		expect(run('git', ['branch', '-r'], root)).toContain('origin/feat/CRMCN-13235');

		await expect(
			app.orchestrator.startTask('CRMCN-13679', { base: 'origin/feat/CRMCN-13235' })
		).rejects.toMatchObject({ code: 'BASE_NOT_FOUND', message: expect.stringContaining('- feat/CRMCN-13219') });

		const started = await app.orchestrator.startTask('CRMCN-13679', { base: 'origin/feat/CRMCN-13219' });
		expect(started.baseBranch).toBe('origin/feat/CRMCN-13219');
		expect(started.confirmation).toContain('PR target: feat/CRMCN-13219');
		expect(run('git', ['rev-parse', 'HEAD'], root)).toBe(
			run('git', ['rev-parse', 'origin/feat/CRMCN-13219'], root)
		);
		const progress = await app.taskStore.loadProgress('CRMCN-13679');
		expect(progress).toMatchObject({ baseRef: 'origin/feat/CRMCN-13219', baseRemoteBranch: 'feat/CRMCN-13219' });
	});

	it('shares decisions, keeps one estimate and sums actual hours across repositories', async () => {
		const stateBaseDir = await useTempStateRoot();
		const h5 = await repo('h5', stateBaseDir);
		const member = await repo('member', stateBaseDir);
		await h5.app.orchestrator.startTask('CRMCN-100', { group: 'CRMCN-100' });
		await member.app.orchestrator.startTask('CRMCN-100', { group: 'CRMCN-100' });

		await h5.app.orchestrator.generatePlan('CRMCN-100', {
			draft: draft([{ question: 'Replace the disclaimer?', answer: 'Keep the widget line', source: 'user' }]),
		});
		const memberPlan = await member.app.orchestrator.generatePlan('CRMCN-100', {
			draft: draft([{ question: 'Translate Traditional Chinese?', answer: 'No', source: 'user' }]),
		});
		expect(memberPlan.group).toEqual({ id: 'CRMCN-100', pushed: 1, pulled: 1 });
		expect(memberPlan.plan.decisions?.map((item) => item.answer)).toEqual(['No', 'Keep the widget line']);
		const conflict = await member.app.orchestrator.generatePlan('CRMCN-100', {
			draft: draft([{ question: 'Replace the disclaimer?', answer: 'Use the PRD text', source: 'user' }]),
		});
		expect(conflict.warnings?.[0]).toMatch(/conflict.*Keep the widget line/);
		const h5Group = await h5.app.orchestrator.syncGroup('CRMCN-100');
		expect(h5Group.pulled).toBe(1);
		expect(h5Group.members.map((item) => item.repository)).toEqual(['h5', 'member']);

		const estimate = {
			role: 'dev' as const,
			withoutAiHours: 4,
			withAiHours: 2,
			confidence: 'medium' as const,
			assumptions: [],
		};
		const recorded = await h5.app.orchestrator.productivity.estimate('CRMCN-100', estimate);
		expect(recorded.group).toBe('CRMCN-100');
		await expect(member.app.orchestrator.productivity.estimate('CRMCN-100', estimate)).rejects.toThrow(
			/already has a dev estimate.*recorded in h5/
		);

		const partial = await h5.app.orchestrator.productivity.close('CRMCN-100', {
			role: 'dev',
			hours: 1,
			varianceReasons: [],
			skills: [],
		});
		expect(partial.record.dataCompleteness).toBe('partial');
		expect(partial.record.warnings).toContain('Waiting for actual hours from: member.');
		await expect(
			member.app.orchestrator.productivity.close('CRMCN-100', {
				role: 'dev',
				hours: 3,
				varianceReasons: [],
				skills: [],
			})
		).rejects.toThrow(/Actual 4h across the group/);
		const closed = await member.app.orchestrator.productivity.close('CRMCN-100', {
			role: 'dev',
			hours: 3,
			varianceReasons: ['requirement-change'],
			skills: [],
		});
		expect(closed.record).toMatchObject({
			repository: 'h5+member',
			dataCompleteness: 'complete',
			eligibleForSavingRate: true,
			closed: true,
		});
		expect(closed.record.roles[0]?.actual?.hours).toBe(4);
		expect(closed.record.roles[0]?.varianceVsAiEstimateHours).toBe(2);

		const all = await h5.app.orchestrator.productivity.reportAll();
		expect(all).toMatchObject({ tasks: 1, complete: 1, duplicateEstimateRisk: 0 });
		const csv = await fs.readFile(all.csvPath, 'utf8');
		expect(csv).toContain('CRMCN-100,Task total,dev,4,2,4,agent-led');
		expect(csv.split('\n').filter((line) => line.includes('Task total'))).toHaveLength(1);
	});

	it('flags the same ticket in ungrouped repositories and drops the duplicate estimate on join', async () => {
		const stateBaseDir = await useTempStateRoot();
		const first = await repo('first', stateBaseDir);
		const second = await repo('second', stateBaseDir);
		const estimate = {
			role: 'dev' as const,
			withoutAiHours: 4,
			withAiHours: 2,
			confidence: 'medium' as const,
			assumptions: [],
		};
		for (const { app } of [first, second]) {
			await app.orchestrator.startTask('CRMCN-200');
			await app.orchestrator.generatePlan('CRMCN-200');
			await app.orchestrator.productivity.estimate('CRMCN-200', estimate);
		}
		expect((await first.app.orchestrator.productivity.reportAll()).duplicateEstimateRisk).toBe(1);

		await first.app.orchestrator.joinGroup('CRMCN-200', 'CRMCN-200');
		const joined = await second.app.orchestrator.joinGroup('CRMCN-200', 'CRMCN-200');
		expect(joined.warnings[0]).toMatch(/dropped: group CRMCN-200 already has one from first/);
		expect(joined.estimates).toBe(1);
		await expect(second.app.orchestrator.joinGroup('CRMCN-200', 'other')).rejects.toMatchObject({
			code: 'GROUP_CONFLICT',
		});
		const report = await second.app.orchestrator.productivity.report('CRMCN-200');
		expect(report.record.roles[0]?.latest?.withAiHours).toBe(2);
		expect((await first.app.orchestrator.productivity.reportAll()).duplicateEstimateRisk).toBe(0);
	});
});
