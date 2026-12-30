import fs from 'fs-extra';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { memoryReview } from '../../../../src/application/queries/project-memory.js';
import { learnLessons } from '../../../../src/core/memory/backend.js';
import { distill } from '../../../../src/core/memory/knowledge.js';
import { ensureProjectMemory } from '../../../../src/core/memory/palace.js';
import { dashboardServer } from '../helpers/server.js';

const decisions = '/memory/decisions';
const personal = '/memory?workspace=user';
const preview = { query: 'checkout', role: 'coding', profile: 'standard', files: [] };
const lesson = { workspace: 'user', type: 'addLesson', text: 'checkout private' };
const preference = { workspace: 'user', type: 'addPreference', topic: 'checkout.tests', value: 'run locally' };

async function setup() {
	const { get, write, local, project } = await dashboardServer();
	const read = async (workspace = 'user') => {
		const result = await get('/memory?workspace=' + workspace);
		expect(result.statusCode).toBe(200);
		return result.json<Awaited<ReturnType<typeof memoryReview>>>();
	};
	const recall = async (workspace = 'user') => {
		const response = await write('/memory/recall?workspace=' + workspace, preview);
		expect(response.statusCode).toBe(200);
		return response.json<{ selected: { text: string }[] }>().selected.map((row) => row.text);
	};
	const decide = async (data: object, status = 204) => expect((await write(decisions, data)).statusCode).toBe(status);
	return { get, write, local, project, read, recall, decide };
}

it('reviews private lessons before binding a project and invalidates old decisions', async () => {
	const { get, read, recall, decide } = await setup();
	expect((await get('/memory')).json()).toMatchObject({ mode: 'unbound' });
	expect((await get(personal)).json()).toEqual({
		workspace: 'user',
		insights: [],
		review: { history: [], pending: [], decisions: [] },
	});
	await decide(lesson);
	await decide(lesson, 409);
	const { insights } = await read();
	expect(insights).toHaveLength(1);
	const { id, revision } = insights[0]!;
	expect(await recall()).toEqual([]);
	const approve = { workspace: 'user', type: 'lesson', id, revision, status: 'approved' };
	await decide(approve);
	expect(await recall()).toEqual([lesson.text]);
	await decide({ ...approve, status: 'rejected' }, 409);
	const current = (await read()).insights[0]!;
	expect(current.status).toBe('approved');
	await decide({ ...approve, status: 'rejected', revision: current.revision });
	expect(await recall()).toEqual([]);
});

it('keeps project reviews isolated while allowing approved private lessons in project recall', async () => {
	const { local, project, read, recall, decide } = await setup();
	const other = await project('other');
	for (const { root } of [local, other]) await ensureProjectMemory(root);
	await learnLessons(local.root, 'PJ-1', [
		{ kind: 'review', source: 'review', scope: local.workspace, text: 'checkout project' },
	]);
	const { id, revision } = (await read(local.workspace)).insights[0]!;
	const approve = { type: 'lesson', id, revision, status: 'approved' };
	await decide({ ...approve, workspace: other.workspace }, 409);
	await decide({ ...approve, workspace: 'user' }, 409);
	await decide({ ...approve, workspace: local.workspace }, 409);
	expect(await recall(local.workspace)).toEqual([]);
	const draft = {
		category: '业务',
		title: '结算',
		scenario: '结算页',
		rule: 'checkout project',
		comparison: '遵循项目结算规则',
		sources: [id],
		boundary: '仅限站内结算',
		verification: '提交后检查订单状态',
	};
	expect(() => distill(local.root, [{ ...draft, boundary: undefined }])).toThrow('boundary');
	expect(() => distill(local.root, [{ ...draft, verification: '  ' }])).toThrow('verification');
	await expect(distill(local.root, [{ ...draft, sources: ['000000000000'] }])).rejects.toThrow(
		'Unavailable evidence'
	);
	expect((await read(local.workspace)).insights).toHaveLength(1);
	await distill(local.root, [draft]);
	const candidate = (await read(local.workspace)).insights.find((i) => i.knowledge)!;
	expect(candidate.knowledge).toMatchObject({ boundary: draft.boundary, verification: draft.verification });
	await decide({ ...approve, workspace: local.workspace, id: candidate.id, revision: candidate.revision });
	expect((await read()).insights).toEqual([]);
	await decide(lesson);
	const item = (await read()).insights[0]!;
	await decide({ ...approve, workspace: 'user', id: item.id, revision: item.revision });
	expect(await recall()).toEqual([lesson.text]);
	expect(await recall(other.workspace)).toEqual([lesson.text]);
	expect((await recall(local.workspace)).sort()).toEqual([
		lesson.text,
		'结算 · 结算页 · checkout project · 仅限站内结算 · 提交后检查订单状态',
	]);
	expect((await read(other.workspace)).insights).toEqual([]);
});

it('defers, resolves and undoes private preferences with scope-specific revisions', async () => {
	const { decide, read, recall, local } = await setup();
	await ensureProjectMemory(local.root);
	await decide(preference);
	await decide(preference, 409);
	const pending = (await read()).review.pending[0]!;
	expect(pending.options).toEqual(['user', 'keep', 'defer']);
	expect((await read(local.workspace)).review.pending).toEqual([]);
	const decision = { workspace: 'user', type: 'preference', revision: pending.revision };
	await decide({ ...decision, choice: 'project' }, 409);
	await decide({ ...decision, choice: 'defer' });
	const deferred = (await read()).review.pending[0]!;
	expect(deferred.deferred).toBe(true);
	await decide({ ...decision, choice: 'user' }, 409);
	await decide({ ...decision, choice: 'user', revision: deferred.revision });
	const { review } = await read();
	expect(review.pending).toEqual([]);
	expect(review.decisions.map((d) => d.choice).sort()).toEqual(['defer', 'user']);
	expect(await recall(local.workspace)).toEqual(['checkout.tests = run locally']);
	const undo = { type: 'undoPreference', revision: review.history[0]!.undo };
	await decide({ ...undo, workspace: local.workspace }, 409);
	await decide({ ...undo, workspace: 'user' });
	expect(await recall()).toEqual([]);
	expect(await recall(local.workspace)).toEqual([]);
});

it('rejects invalid writes without persisting input or exposing sensitive values', async () => {
	const { write, read, local, decide } = await setup();
	for (const header of ['origin', 'x-vibe-csrf'])
		expect((await write(decisions, lesson, 'POST', { [header]: '' })).statusCode).toBe(403);
	expect((await write(decisions + '?workspace=user', lesson)).statusCode).toBe(403);
	for (const input of [
		{ ...lesson, workspace: local.workspace },
		{ ...lesson, text: ' ' },
		{ ...preference, topic: 'bad topic' },
		{ ...lesson, root: local.root },
	])
		await decide(input, 400);
	for (const input of [
		{ ...lesson, text: 'password=example' },
		{ ...preference, value: 'password=example' },
	]) {
		const response = await write(decisions, input);
		expect(response.statusCode).toBe(409);
		expect(response.body).not.toContain('example');
	}
	expect(await read()).toMatchObject({ insights: [], review: { pending: [], history: [] } });
});

it('distinguishes missing workspaces, inactive projects and private storage errors', async () => {
	const { get, write, local, decide } = await setup();
	const workspace = 'ffffffffffff';
	expect((await get('/memory?workspace=' + workspace)).statusCode).toBe(404);
	expect((await write('/memory/recall?workspace=' + workspace, preview)).statusCode).toBe(404);
	await decide({ workspace, type: 'undoPreference', revision: 'a'.repeat(64) }, 404);
	expect((await write('/memory/recall', preview)).statusCode).toBe(409);
	expect((await write('/memory/recall', preview, 'POST', { origin: '' })).statusCode).toBe(403);
	await ensureProjectMemory(local.root);
	await fs.chmod(path.join(path.dirname(local.root), 'state', 'memory-palace'), 0o755);
	const error = await get(personal);
	expect(error.statusCode).toBe(503);
	expect(error.json()).toEqual({ reason: '请检查状态目录的所有者与访问权限。' });
});

it('separates correction decisions from approval and rejects stale corrections', async () => {
	const { local, read, decide, recall } = await setup();
	const { root, workspace } = local;
	await ensureProjectMemory(root);
	for (const key of ['PJ-1', 'PJ-2']) {
		await learnLessons(root, key, [
			{
				kind: 'finding',
				source: 'review',
				scope: workspace,
				text: 'checkout mismatch',
				suggestion: 'refresh totals',
			},
		]);
	}
	const item = async () => (await read(workspace)).insights[0]!;
	const initial = await item();
	expect(initial).toMatchObject({ state: 'pending', status: 'pending', tasks: ['PJ-1', 'PJ-2'] });
	const correction = { workspace, type: 'correction', action: 'accept', revision: initial.revision };
	await decide(correction);
	const accepted = await item();
	expect(accepted).toMatchObject({ state: 'accepted', status: 'pending' });
	expect(accepted.history.at(-1)?.action).toBe('accept');
	expect(await recall(workspace)).toEqual([]);
	await decide({ ...correction, action: 'reject' }, 409);
	await decide({ ...correction, action: 'undo', revision: accepted.revision });
	expect((await item()).state).toBe('pending');
});

it('edits only current pending project knowledge, preserves evidence and rejects collisions', async () => {
	const { local, read, decide, recall } = await setup();
	const { root, workspace } = local;
	await ensureProjectMemory(root);
	await learnLessons(root, 'PJ-5', [{ kind: 'review', source: 'handoff', scope: workspace, text: 'checkout note' }]);
	const source = (await read(workspace)).insights[0]!;
	const fields = {
		title: '领取优惠',
		scenario: '结算页',
		rule: 'checkout old',
		comparison: '避免重复提交',
		boundary: '限站内',
		verification: '只收到一次请求',
	};
	const draft = { ...fields, category: '业务', sources: [source.id] };
	await distill(root, [draft, { ...draft, rule: 'checkout existing' }]);
	const items = async () => (await read(workspace)).insights;
	const before = await items();
	const pending = before.find((i) => i.text === fields.rule)!;
	const edit = {
		type: 'editKnowledge',
		workspace,
		revision: pending.revision,
		fields: { ...fields, rule: 'checkout updated' },
	};
	await decide({ ...edit, workspace: 'user' }, 400);
	await decide({ ...edit, revision: source.revision }, 409);
	await decide({ ...edit, fields: { ...fields, rule: 'checkout existing' } }, 409);
	await decide({ ...edit, fields: { ...fields, rule: 'token=secret' } }, 409);
	expect(await items()).toEqual(before);
	await decide(edit);
	await decide(edit, 409);
	const approved = (await items()).filter((i) => i.status === 'approved');
	expect(approved).toHaveLength(1);
	expect(approved[0]).toMatchObject({
		text: 'checkout updated',
		tasks: ['PJ-5'],
		sources: [source.id],
		knowledge: { strategy: 'rewrite' },
	});
	expect((await recall(workspace)).join()).toContain('checkout updated');
	expect((await items()).find((i) => i.id === pending.id)?.status).toBe('rejected');
	const other = before.find((i) => i.text === 'checkout existing')!;
	await decide({
		...edit,
		revision: other.revision,
		fields: { ...fields, rule: `- ${other.text}。`, title: '调整标题' },
	});
	expect((await items()).find((i) => i.id === other.id)).toMatchObject({
		status: 'approved',
		knowledge: { title: '调整标题' },
	});

	await distill(root, [{ ...draft, rule: 'checkout obsolete' }]);
	const stale = (await items()).find((i) => i.text === 'checkout obsolete')!;
	await decide({ type: 'lesson', workspace, id: source.id, revision: source.revision, status: 'rejected' });
	await decide({ ...edit, revision: stale.revision, fields: { ...fields, rule: 'checkout invalid' } }, 409);
	expect((await items()).find((i) => i.id === stale.id)?.paused).toBe(true);
});
