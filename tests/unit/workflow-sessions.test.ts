import fs from 'fs-extra';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { RoleBrief } from '../../src/core/contracts/brief-schema.js';
import { hash } from '../../src/core/portable/artifacts.js';
import {
	assertSessionAvailable,
	codingDelta,
	readAssignments,
	reviewWorker,
	selectDev,
	type Assignment,
} from '../../src/core/portable/sessions.js';
import { createTempDir } from '../helpers/test-env.js';

const base = {
	contractVersion: '1.0.0' as const,
	briefVersion: '1.0.0' as const,
	attemptId: 'first',
	runId: 'current',
	jiraKey: 'PJ-1',
	summary: 'edit',
	acceptanceCriteria: [],
	contextPath: 'context',
	reportPath: 'report',
	repository: { root: 'repo', baseSha: 'base', headSha: 'head' },
	diffRange: 'base..head',
	rules: [],
	lessons: [],
	decisions: [],
	notes: [],
	handoff: [],
	contextSources: [],
	reviewContext: { contextVersion: 'v1', issueVersion: 'v1' },
};
function coding(dev?: string) {
	return {
		...base,
		role: 'coding' as const,
		step: {
			id: 1,
			dev,
			title: 'Edit',
			description: 'Edit page',
			expectedFiles: ['page.ts'],
			verifyCommands: [],
			commitMessage: 'edit',
		},
	};
}
function assigned(brief: RoleBrief, sessionId = 'dev'): Assignment {
	return { brief, sessionId, cancelled: false, dispatchedAt: '2026-01-01' };
}
const review: RoleBrief = { ...base, role: 'plan-review', step: null, steps: [coding().step], planPath: 'plan' };
it('defaults to business and reserves the research session for the shared infrastructure role', () => {
	expect(selectDev({}, [], 'r').session).toEqual({ owner: 'business', action: 'CREATE' });
	expect(selectDev({ dev: 'infra' }, [], 'r').session).toEqual({ owner: 'infra', action: 'RESUME', sessionId: 'r' });
	expect(selectDev({ dev: 'infra:table' }, [], 'r').session.action).toBe('CREATE');
	assertSessionAvailable([], 'r', 'r', coding('infra'));
	for (const next of [review, coding(), coding('infra:table'), undefined])
		expect(() => assertSessionAvailable([], 'r', 'r', next)).toThrow(/reserved/);
});
it('uses the latest matching assignment and never falls back to older sessions after cancellation', () => {
	const history = [
		assigned(review, 'reviewer'),
		assigned(coding('business:email'), 'email'),
		{ ...assigned(coding('infra'), 'new'), cancelled: true },
		assigned(coding('infra'), 'old'),
	];
	expect(selectDev({ dev: 'infra' }, history, 'research').session).toEqual({
		action: 'REPLACE',
		sessionId: 'new',
		owner: 'infra',
	});
	expect(selectDev({ dev: 'business:email' }, history).session).toMatchObject({
		action: 'RESUME',
		sessionId: 'email',
	});
	expect(selectDev({}, history).session.action).toBe('CREATE');
});
it('allows same-owner follow-ups and independent re-review but blocks cross-role and module reuse', () => {
	const history = [assigned(coding()), assigned(review, 'reviewer')];
	assertSessionAvailable(history, 'dev', undefined, coding('business'));
	assertSessionAvailable(history, 'reviewer', undefined, {
		...base,
		role: 'branch-review',
		step: null,
		steps: review.steps,
		reviewBaseSha: 'base',
	});
	for (const next of [review, coding('business:email'), coding('infra'), undefined])
		expect(() => assertSessionAvailable(history, 'dev', undefined, next)).toThrow(/fresh worker/);
	expect(() => assertSessionAvailable(history, 'reviewer', undefined, coding())).toThrow(/fresh worker/);
	expect(reviewWorker('plan-review')).toEqual({ owner: 'reviewer', action: 'CREATE' });
	expect(reviewWorker('branch-review', 'r')).toEqual({ owner: 'reviewer', action: 'RESUME', sessionId: 'r' });
	expect(reviewWorker('verify', 'r')).toEqual({ owner: 'verify', action: 'CREATE' });
	expect(reviewWorker('fix')).toBeUndefined();
});
it('loads only dispatched attempts in this run, newest first, and rejects modified briefs', async ({
	onTestFinished,
}) => {
	const dir = await createTempDir('session-history-');
	onTestFinished(() => fs.remove(dir));
	for (const [id, runId] of [
		['a', 'current'],
		['b', 'current'],
		['c', 'other'],
	] as const) {
		const root = path.join(dir, 'attempts', id);
		const raw = JSON.stringify({ ...coding(), attemptId: id, runId });
		await fs.outputFile(path.join(root, 'brief.json'), raw);
		await fs.writeJson(path.join(root, 'envelope.json'), { briefHash: hash(raw) });
		await fs.writeJson(path.join(root, 'dispatch.json'), { sessionId: id, dispatchedAt: id });
	}
	await fs.ensureDir(path.join(dir, 'attempts', 'draft'));
	await fs.outputJson(path.join(dir, 'attempts', 'b', 'cancelled.json'), {});
	expect(await readAssignments(dir, 'current')).toMatchObject([
		{ sessionId: 'b', cancelled: true },
		{ sessionId: 'a', cancelled: false },
	]);
	await fs.appendFile(path.join(dir, 'attempts', 'a', 'brief.json'), ' ');
	await expect(readAssignments(dir, 'current')).rejects.toThrow(/content changed/);
});
it('sends changed sources and handoffs and explicitly removes stale entries', () => {
	const source = (id: string) => ({ id, kind: 'code' as const, reference: id, snapshotPath: id, contentHash: 'v1' });
	const old = {
		...coding(),
		acceptanceTrace: [],
		contextSources: ['stable', 'changed', 'gone'].map(source),
		handoff: [{ from: 'coding' as const, sourceId: 'gone', summary: 'old' }],
	};
	const current = {
		...coding(),
		attemptId: 'second',
		contextSources: [source('stable'), { ...source('changed'), contentHash: 'v2' }],
		handoff: [{ from: 'coding' as const, sourceId: 'changed', summary: 'new' }],
	};
	const delta = codingDelta(old, current, 'hash');
	expect(delta).toMatchObject({
		previousAttemptId: 'first',
		attemptId: 'second',
		briefHash: 'hash',
		removed: ['acceptanceTrace'],
		changedSources: [current.contextSources[1]],
		removedSourceIds: ['gone'],
		removedHandoffIds: ['gone'],
		updatedHandoffs: current.handoff,
	});
	expect(delta).not.toHaveProperty('repository');
});
