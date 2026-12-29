import fs from 'fs-extra';
import { describe, expect, it } from 'vitest';
import {
	pendingDecision,
	recordDecision,
	requireDecisions,
	requirementRisks,
} from '../../src/core/approval/decision.js';
import { coversFile } from '../../src/core/portable/repair.js';
import type { ExecutionPlan, ProgressState } from '../../src/core/shared/types.js';
import { FileTaskStore } from '../../src/core/state/task-store.js';
import { createTempDir } from '../helpers/test-env.js';

const key = 'PJ-42';
const step = {
	id: 1,
	title: 'Save',
	description: 'Save',
	status: 'pending' as const,
	expectedFiles: ['a', 'b'],
	commitMessage: 'save',
	verifyCommands: ['lint'],
};
const plan: ExecutionPlan = {
	jiraKey: key,
	branch: 'feat',
	summary: 'Save',
	steps: [step],
	risks: [],
	assumptions: [],
};
const progress: ProgressState = {
	jiraKey: key,
	branch: 'feat',
	status: 'planned',
	commits: [],
	portable: { runId: 'run', baseSha: 'base', leadSessionId: 'lead' },
};
const issue = { key, summary: '支付', links: [], labels: [], acceptanceCriteria: ['save'] };
const sensitive = { ...progress, sensitiveRequirements: requirementRisks(issue, false) };
describe('human decisions', () => {
	it('keeps permission, missing criteria and financial risk independent', () => {
		const issue = { key, summary: 'Edit', links: [], labels: ['PII'], acceptanceCriteria: [] };
		expect(requirementRisks(issue, true)).toEqual([
			'Permission change',
			...sensitive.sensitiveRequirements,
			'Missing acceptance criteria',
		]);
		expect(requirementRisks({ ...issue, labels: [], acceptanceCriteria: ['repayments'] }, false)).toEqual([]);
	});
	it('prioritizes unanswered blockers over consent, including before a plan exists', () => {
		const p = { ...sensitive, human: { blocked: ['Which account?'] } };
		expect(pendingDecision(p, null)).toMatchObject({ action: 'clarify', digest: undefined });
		expect(() => requireDecisions(p, plan)).toThrow(/Which account/);
		expect(pendingDecision({ ...p, status: 'aborted' }, plan)).toBeUndefined();
		expect(pendingDecision(progress, null)).toBeUndefined();
	});
	it('does not request a second approval for an answered clarification or accept a lead assumption as consent', () => {
		const p = { ...progress, human: { resolved: ['Which account?', 'Which account?'] } };
		const answer = { question: 'Which account?', answer: 'Local' };
		expect(pendingDecision(p, { ...plan, decisions: [{ ...answer, source: 'user' }] })).toBeUndefined();
		expect(pendingDecision(p, { ...plan, decisions: [{ ...answer, source: 'lead' }] })?.reasons).toEqual([
			answer.question,
		]);
	});
	it('rejects stale combined approvals atomically and binds each scope separately', async ({ onTestFinished }) => {
		const root = await createTempDir('decision-');
		onTestFinished(() => fs.remove(root));
		const store = new FileTaskStore(root);
		await store.saveIssue(key, issue);
		await store.saveProgress(key, sensitive);
		await store.savePlan(key, plan);
		const pending = pendingDecision((await store.loadProgress(key))!, plan)!;
		expect(pending.second?.stage).toBe('architecture');
		const receipt = {
			jiraKey: key,
			kind: 'vibe-human-approval-v1',
			stage: pending.stage,
			digest: pending.digest,
			approvedBy: 'user',
			reason: '两项都同意',
		};
		await expect(recordDecision(store, key, receipt, undefined, 'old')).rejects.toThrow(/changed/);
		expect((await store.loadProgress(key))?.human).toBeUndefined();
		await recordDecision(store, key, receipt, undefined, pending.second!.digest);
		const saved = (await store.loadProgress(key))!;
		expect(saved.human?.approvals?.map((a) => a.value.stage)).toEqual(['requirement', 'architecture']);
		await expect(recordDecision(store, key, receipt)).rejects.toThrow(/stale/);
		const fix = { ...step, origin: 'fix' as const, id: 2 };
		const revised = { ...plan, steps: [{ ...step, expectedFiles: ['b', 'a'], verifyCommands: ['build'] }, fix] };
		expect(pendingDecision(saved, revised)).toBeUndefined();
		expect(pendingDecision(saved, { ...plan, steps: [step, { ...fix, expectedFiles: ['c'] }] })?.stage).toBe(
			'architecture'
		);
		await store.saveRequirement(key, {
			version: '1.0.0',
			issue,
			materials: [{ reference: 'design', content: '调整' }],
		});
		expect(pendingDecision((await store.loadProgress(key))!, plan)?.stage).toBe('requirement');
	});
});

it('keeps only repairs within approved directory, file and glob boundaries under the same approval', () => {
	const state = { ...progress, human: { escalation: ['共享缓存'] } };
	const initial = { ...step, expectedFiles: ['src/list/', 'src/config.ts', 'doc/*.md'] };
	const digest = (file?: string) =>
		pendingDecision(state, {
			...plan,
			steps: file ? [initial, { ...step, id: 2, origin: 'fix', expectedFiles: [file] }] : [initial],
		})!.digest;
	for (const file of ['src/list/components/edit.ts', 'src/config.ts', 'doc/item.md']) {
		expect(coversFile(initial, file)).toBe(true);
		expect(digest(file)).toBe(digest());
	}
	for (const file of [
		'src/lists/edit.ts',
		'src/list/../x',
		'src/list/.git/x',
		'src/list/**',
		'src/list/a\\b',
		'src/other.ts',
		'/src/list/a',
		'doc/a/b.md',
	]) {
		expect(coversFile(initial, file)).toBe(false);
		expect(digest(file)).not.toBe(digest());
	}
});
