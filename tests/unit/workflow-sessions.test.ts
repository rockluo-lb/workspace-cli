import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { RoleBrief } from '../../src/core/contracts/brief-schema.js';
import { createQueryApp } from '../../src/core/create-app.js';
import * as artifacts from '../../src/core/portable/artifacts.js';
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
import { createTempRepo } from '../helpers/test-repo.js';

import { base, coding } from '../helpers/role-brief.js';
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
it('loads only dispatched attempts in this run, newest first, and rejects modified briefs', async () => {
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

async function activeWorker() {
	const dir = await createTempDir('active-worker-');
	vi.stubEnv('VIBE_STATE_ROOT', dir);
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await fs.remove(dir);
	});
	const {
		taskStore,
		orchestrator: { portable },
	} = await createQueryApp(dir);
	const key = base.jiraKey;
	const progress = {
		jiraKey: key,
		branch: 'feat',
		commits: [],
		status: 'coding' as const,
		portable: { runId: base.runId, baseSha: 'base', leadSessionId: 'lead' },
	};
	await taskStore.saveIssue(key, { key, summary: '保存', links: [], labels: [], acceptanceCriteria: ['保存成功'] });
	await taskStore.saveProgress(key, progress);
	const attemptId = randomUUID();
	const task = taskStore.taskDir(key);
	const attempt = path.join(task, 'attempts', attemptId);
	const raw = JSON.stringify({ ...coding(), attemptId });
	await fs.outputFile(path.join(attempt, 'brief.json'), raw);
	await fs.writeJson(path.join(attempt, 'envelope.json'), { briefHash: hash(raw) });
	await fs.outputJson(path.join(task, 'active-dispatch.json'), { attemptId, sessionId: 'worker' });
	return { key, portable, progress, task, attempt, attemptId };
}

it('prioritizes an interrupted commit over dispatch and an active dispatch over new work', async () => {
	const { key, portable, progress, attemptId } = await activeWorker();
	expect(await portable.activeBrief(key)).toMatchObject({ role: 'coding', step: 1, attemptId });
	expect(await portable.nextAction(key)).toMatchObject({
		actionKind: 'wait',
		nextAction: expect.stringContaining('vibe finish PJ-1'),
	});
	await expect(portable.ensureIdle(key)).rejects.toThrow(/active worker/);
	await fs.outputJson(portable.commitIntentPath(key, progress), { step: 1 });
	expect(await portable.nextAction(key)).toEqual({ actionKind: 'commit', nextAction: 'vibe commit PJ-1 --step 1' });
});
it('rejects malformed, stale and unchecked worker results without releasing the current assignment', async () => {
	const { key, portable, attemptId } = await activeWorker();
	const accept = (data: object) => portable.acceptFile(key, Buffer.from(JSON.stringify(data)));
	const result = { attemptId, summary: '完成', verdict: 'pass' };
	await expect(portable.acceptFile(key, Buffer.from('{'))).rejects.toMatchObject({ code: 'INVALID_RESULT' });
	await expect(accept({ ...result, summary: ' ' })).rejects.toMatchObject({ code: 'INVALID_RESULT' });
	await expect(accept({ ...result, attemptId: 'stale' })).rejects.toMatchObject({ code: 'DISPATCH_MISMATCH' });
	await expect(accept(result)).rejects.toMatchObject({ code: 'CHECKS_OUTDATED' });
	expect(await portable.activeBrief(key)).toMatchObject({ attemptId });
});
it('blocks a modified brief on resume and records cancellation only after the worker stops', async () => {
	const { key, portable, attempt, attemptId } = await activeWorker();
	await fs.appendFile(path.join(attempt, 'brief.json'), ' ');
	await expect(portable.nextAction(key)).rejects.toThrow(/content changed/);
	await expect(portable.cancel(key, false)).rejects.toThrow(/Stop/);
	expect(await portable.cancel(key, true, 'interrupted')).toEqual({ cancelled: attemptId });
	expect(await fs.readJson(path.join(attempt, 'cancelled.json'))).toMatchObject({ attemptId, reason: 'interrupted' });
	expect(await portable.activeBrief(key)).toBeUndefined();
});

it('publishes complete dispatches exclusively even for identical concurrent claims', async () => {
	const { task } = await activeWorker();
	const target = path.join(task, 'claim.json');
	const data = Buffer.from(JSON.stringify({ attemptId: randomUUID() }));
	const claim = () => artifacts.retainBytes(data, target, 'reject');
	const results = await Promise.allSettled([claim(), claim()]);
	expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
	await expect(artifacts.retainBytes(Buffer.from('{}'), target, 'reject')).rejects.toMatchObject({ code: 'EEXIST' });
	expect(await fs.readFile(target)).toEqual(data);
});

it('requires explicit stop confirmation for an empty registration and preserves malformed records', async () => {
	const { key, portable, task } = await activeWorker();
	const file = path.join(task, 'active-dispatch.json');
	await fs.writeFile(file, '');
	await expect(portable.ensureIdle(key)).rejects.toThrow(/dispatch-cancel/);
	await expect(portable.cancel(key, false)).rejects.toThrow(/Stop/);
	expect(await portable.cancel(key, true)).toEqual({ cancelled: null, clearedEmptyRegistration: true });
	expect(await fs.pathExists(file)).toBe(false);
	await fs.writeFile(file, '{');
	await expect(portable.cancel(key, true)).rejects.toThrow();
	expect(await fs.readFile(file, 'utf8')).toBe('{');
});

it('never claims a worker slot during an interrupted reviewer change and retries safely', async () => {
	const state = await createTempDir('reviewer-state-');
	vi.stubEnv('VIBE_STATE_ROOT', state);
	const root = await createTempRepo();
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await fs.remove(root);
		await fs.remove(state);
	});
	const {
		taskStore,
		orchestrator: { portable },
	} = await createQueryApp(root);
	const key = base.jiraKey;
	await taskStore.saveIssue(key, { key, summary: '保存', links: [], labels: [], acceptanceCriteria: ['保存成功'] });
	await taskStore.saveProgress(key, {
		jiraKey: key,
		branch: 'main',
		status: 'planned',
		commits: [],
		portable: { runId: base.runId, baseSha: 'base', leadSessionId: 'lead' },
	});
	await taskStore.savePlan(key, {
		jiraKey: key,
		branch: 'main',
		summary: '保存',
		steps: [],
		assumptions: [],
		risks: [],
	});
	const dir = taskStore.taskDir(key);
	const active = path.join(dir, 'active-dispatch.json');
	const reviewer = path.join(dir, 'history', base.runId, 'reviewer.json');
	await fs.ensureDir(path.join(dir, 'attempts'));
	await fs.outputJson(reviewer, { sessionId: 'old' });
	const replace = () => portable.replaceReviewer(key, 'new', '会话中断', true, 'old');
	await fs.writeJson(active, { attemptId: randomUUID(), sessionId: 'worker' });
	await expect(replace()).rejects.toThrow(/active attempt/);
	expect((await fs.readJson(active)).sessionId).toBe('worker');
	await fs.unlink(active);
	const write = vi.spyOn(artifacts, 'writeOnce').mockImplementationOnce(async () => {
		expect(await fs.pathExists(active)).toBe(false);
		throw Error('interrupted');
	});
	try {
		await expect(replace()).rejects.toThrow('interrupted');
	} finally {
		write.mockRestore();
	}
	expect((await fs.readJson(reviewer)).sessionId).toBe('old');
	expect((await replace()).sessionId).toBe('new');
	expect(await fs.pathExists(active)).toBe(false);
});
