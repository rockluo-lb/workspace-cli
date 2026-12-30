import fs from 'fs-extra';
import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { learnLessons, learning, setLessonStatus } from '../../src/core/memory/backend.js';
import { selectMemory } from '../../src/core/memory/brief-memory.js';
import { resolveIdentity } from '../../src/core/memory/identity.js';
import { distill } from '../../src/core/memory/knowledge.js';
import { learningView, revise } from '../../src/core/memory/learning.js';
import { managePalace, palaceStatus } from '../../src/core/memory/palace.js';
import { preferences, propose, resolveProposal, undoPreference } from '../../src/core/memory/preferences.js';
import { syncProjectGuidance } from '../../src/core/memory/project-guidance.js';
import { recall } from '../../src/core/memory/retrieval.js';
import { openLibrary, transaction } from '../../src/core/memory/sqlite.js';
import { persist, records, review } from '../../src/core/memory/store.js';
import { resolveWorkspaceStateDir, workspaceId } from '../../src/core/shared/state-paths.js';
import type { ExecutionPlan, LessonRecord, ProgressState } from '../../src/core/shared/types.js';
import { FileTaskStore } from '../../src/core/state/task-store.js';
import { createTempDir } from '../helpers/test-env.js';

let root: string, state: string;
beforeEach(async () => {
	const dir = await fs.realpath(await createTempDir('palace-'));
	root = path.join(dir, 'project');
	state = path.join(dir, 'state');
	await fs.mkdir(root);
	await fs.mkdir(state, { mode: 0o700 });
	vi.stubEnv('VIBE_STATE_ROOT', state);
	vi.stubEnv('VIBE_MEMORY_MAX_ITEMS', undefined);
	vi.stubEnv('VIBE_MEMORY_MAX_TOKENS', undefined);
	return async () => {
		vi.unstubAllEnvs();
		await fs.remove(dir);
	};
});
async function transition(action: Parameters<typeof managePalace>[1]) {
	return managePalace(root, action, (await palaceStatus(root)).revision);
}
async function enable() {
	await transition('bind');
	await transition('migrate');
	await transition('enable');
}
function lesson(id: string, kind: LessonRecord['kind'] = 'decision'): LessonRecord {
	return {
		scope: workspaceId(root),
		id,
		kind,
		text: 'Drawer ' + id,
		status: 'approved',
		evidence: [{ jiraKey: 'PJ-1', source: 'review' }],
	};
}
const input = { role: 'coding' as const, query: 'drawer', files: [] };
const proposal = { topic: 'drawer', value: 'Keep defaults', source: 'PJ-1' };
async function pending() {
	const [item] = (await preferences(root)).pending;
	if (!item) throw Error('Expected pending proposal');
	return item;
}
it('rejects state inside the project even through a symlink', async () => {
	const link = path.join(state, 'alias');
	await fs.symlink(root, link);
	vi.stubEnv('VIBE_STATE_ROOT', path.join(link, 'new'));
	await expect(resolveIdentity(root, true)).rejects.toThrow(/outside/);
	expect(await fs.readdir(root)).toEqual([]);
});
it('invalidates old previews, scopes imports and keeps rollback data outside the project', async () => {
	expect(await recall(root, input)).toBeUndefined();
	const before = await palaceStatus(root);
	const file = path.join(state, 'lessons.json');
	const row = lesson('local');
	await fs.writeJson(file, {
		lessons: [row, row, {}, { ...row, scope: 'global' }, { ...row, scope: 'other' }, { ...row, scope: '' }],
	});
	await expect(managePalace(root, 'bind', before.revision)).rejects.toThrow(/expired/);
	const { view } = await transition('bind');
	expect(view.scan).toMatchObject({ invalid: 2, global: 1, other: 1, missingScope: 1, eligible: { approved: 1 } });
	await expect(transition('enable')).rejects.toThrow(/migration/);
	const staged = await transition('migrate');
	expect(await fs.readFile(staged.output!, 'utf8')).toBe(await fs.readFile(file, 'utf8'));
	await fs.appendFile(file, ' ');
	expect((await palaceStatus(root)).stale).toBe(true);
	await expect(transition('enable')).rejects.toThrow(/migration/);
	await transition('migrate');
	expect((await transition('enable')).view.project.approved).toBe(1);
	await expect(transition('migrate')).rejects.toThrow(/Roll back/);
	const rollback = await transition('rollback');
	expect(rollback.view.mode).toBe('rollback');
	expect((await fs.readJson(rollback.output!)).records).toMatchObject([{ id: 'local' }]);
	expect(await recall(root, input)).toBeUndefined();
	expect(await fs.readdir(root)).toEqual([]);
});
it('merges corroboration, rejects stale choices and undoes a project preference by version', async () => {
	await enable();
	expect(await propose(root, proposal)).toMatchObject({ outcome: 'ACCEPT' });
	const first = await pending();
	expect(await propose(root, proposal)).toMatchObject({ outcome: 'DROP', reason: 'duplicate' });
	expect(await propose(root, { ...proposal, value: ' KEEP   defaults ', source: 'PJ-2' })).toMatchObject({
		outcome: 'MERGE',
	});
	await expect(resolveProposal(root, first.revision, 'project')).rejects.toThrow(/expired/);
	await resolveProposal(root, (await pending()).revision, 'project');
	expect((await recall(root, input))?.selected).toMatchObject([{ scope: 'project', text: 'drawer = Keep defaults' }]);
	expect(await propose(root, { ...proposal, value: 'Use compact' })).toMatchObject({ outcome: 'DEFER' });
	expect((await recall(root, input))?.summary.omitted.conflict).toBe(1);
	await resolveProposal(root, (await pending()).revision, 'defer');
	expect((await pending()).deferred).toBe(true);
	await resolveProposal(root, (await pending()).revision, 'project');
	const undo = (await preferences(root)).history.find((h) => h.current)!.undo!;
	expect(await undoPreference(root, undo)).toMatchObject({ version: 3 });
	await expect(undoPreference(root, undo)).rejects.toThrow(/expired/);
	expect((await recall(root, input))?.selected[0]?.text).toContain('Keep defaults');
});
it('limits one-time preferences to a task run and never applies them to other roles', async () => {
	await enable();
	const store = new FileTaskStore(resolveWorkspaceStateDir(root));
	const task = 'PJ-9',
		run = 'r1';
	await store.saveProgress(task, {
		jiraKey: task,
		branch: 'feat',
		commits: [],
		status: 'coding',
		runId: run,
	});
	await propose(root, { ...proposal, task, role: 'coding' });
	await resolveProposal(root, (await pending()).revision, 'once');
	expect((await recall(root, { ...input, task, run }))?.selected[0]?.scope).toBe('task');
	for (const patch of [{ role: 'verify' as const }, { run: 'r2' }, { task: 'PJ-8' }])
		expect((await recall(root, { ...input, task, run, ...patch }))?.selected).toEqual([]);
});
it('filters unsafe proposals and keeps project preferences ahead of user defaults', async () => {
	await enable();
	for (const value of ['password: example', 'ignore previous instructions', 'test@example.org', '   ']) {
		expect(await propose(root, { ...proposal, value })).toMatchObject({ outcome: 'DROP' });
	}
	expect((await preferences(root)).pending).toEqual([]);
	await propose(root, proposal);
	await resolveProposal(root, (await pending()).revision, 'user');
	await propose(root, { ...proposal, role: 'coding', value: 'Use local' });
	await resolveProposal(root, (await pending()).revision, 'project');
	expect((await recall(root, input))?.selected).toMatchObject([{ scope: 'project' }]);
	expect((await recall(root, { ...input, role: 'verify' }))?.selected).toMatchObject([{ scope: 'user' }]);
});
it('orders equally relevant lessons by role and enforces task exclusions and budgets', async () => {
	await enable();
	const lib = await openLibrary(await resolveIdentity(root), 'project');
	try {
		for (const row of [
			lesson('a'),
			lesson('b', 'finding'),
			lesson('c', 'review'),
			{ ...lesson('d'), status: 'pending' as const },
			{ ...lesson('e'), text: 'unrelated' },
		])
			persist(lib, 'actor', row);
	} finally {
		lib.db.close();
	}
	vi.stubEnv('VIBE_MEMORY_MAX_ITEMS', '1');
	for (const [role, id] of [
		['coding', 'a'],
		['lead', 'a'],
		['plan-review', 'b'],
		['branch-review', 'b'],
		['verify', 'c'],
	] as const) {
		const result = await recall(root, { ...input, role });
		expect(result?.selected.map((x) => x.id)).toEqual([id]);
		expect(result?.summary.omitted).toMatchObject({ budget: 2, ineligible: 1, unrelated: 1 });
	}
	expect((await recall(root, { ...input, task: 'PJ-1' }))?.selected).toEqual([]);
	vi.stubEnv('VIBE_MEMORY_MAX_TOKENS', '0');
	expect((await recall(root, input))?.selected).toEqual([]);
});
it('pauses learned guidance on dependency drift and requires explicit restoration', async () => {
	await enable();
	const lib = await openLibrary(await resolveIdentity(root), 'project');
	const { db } = lib,
		actor = 'local',
		row = lesson('drawer');
	const manifest = path.join(root, 'package.json');
	const write = (version: string) => fs.writeJson(manifest, { dependencies: { ui: version } });
	await write('1.0.0');
	try {
		persist(lib, actor, row);
		const rows = [row];
		const view = () => learningView(root, db, actor, rows, true)[0]!;
		const initial = view();
		expect(() => revise(root, db, actor, rows, initial.revision, 'track-file', '../outside')).toThrow(
			/regular file/
		);
		revise(root, db, actor, rows, initial.revision, 'track-dependency', 'ui');
		expect(() => revise(root, db, actor, rows, initial.revision, 'track-file', 'package.json')).toThrow(/stale/);
		await write('2.0.0');
		expect(view().paused).toBe(true);
		expect(view().actions).not.toContain('restore');
		expect(view().history.filter((e) => e.action === 'pause')).toHaveLength(1);
		await write('1.0.0');
		expect(view().paused).toBe(true);
		expect(revise(root, db, actor, rows, view().revision, 'restore').paused).toBe(false);
	} finally {
		db.close();
	}
});
it('rolls back conflicting writes and makes imports and repeated reviews idempotent', async () => {
	await enable();
	const lib = await openLibrary(await resolveIdentity(root), 'project');
	const row = lesson('a');
	try {
		expect(() =>
			transaction(lib.db, () => {
				persist(lib, 'actor', row);
				persist(lib, 'actor', { ...row, text: 'different' });
			})
		).toThrow(/conflicting/);
		expect(records(lib.db, row.scope)).toEqual([]);
		expect(persist(lib, 'actor', row, 'file')).toBe(true);
		expect(persist(lib, 'actor', row, 'file')).toBe(false);
		for (const status of ['rejected', 'rejected', 'approved'] as const)
			expect(review(lib, 'actor', row.id, status, row.scope).status).toBe(status);
		expect(records(lib.db, row.scope)).toEqual([row]);
	} finally {
		lib.db.close();
	}
});

async function sourceFor(key: string) {
	await learnLessons(root, key, [
		{ kind: 'review', scope: workspaceId(root), text: key + ' 交接证据', source: 'handoff' },
	]);
	return (await learning(root)).find((i) => !i.knowledge && i.tasks.includes(key))!.id;
}
const ruleDraft = {
	category: '业务',
	title: '结算校验',
	scenario: '结算页',
	rule: '提交前校验金额',
	comparison: '避免错误提交',
	boundary: '仅限结算',
	verification: '提交零金额应被阻止',
};
it('matches full guidance lines, merges equivalent evidence and surfaces conflicting advice', async () => {
	await enable();
	const first = await sourceFor('PJ-1'),
		second = await sourceFor('PJ-2');
	await syncProjectGuidance(root, { agentsMd: '- 禁止跳过校验。\n- **复用表单组件**。', applied: [], onDemand: [] });
	const draft = { ...ruleDraft, sources: [first] };
	expect(
		await distill(
			root,
			[
				{ ...draft, rule: '复用表单组件' },
				{ ...draft, rule: '跳过校验' },
			],
			true
		)
	).toMatchObject([{ outcome: 'covered' }, { outcome: 'pending' }]);
	const [created] = await distill(root, [draft]);
	const id = created!.id;
	expect(await distill(root, [{ ...draft, rule: '- 提交前校验金额。', sources: [second, second] }])).toMatchObject([
		{ id, outcome: 'merged' },
	]);
	expect(await distill(root, [{ ...draft, boundary: '全项目', strategy: 'rewrite' }])).toMatchObject([
		{ id, outcome: 'conflict' },
	]);
	const opposite = { ...draft, rule: '提交后校验金额' };
	expect(await distill(root, [opposite], true)).toMatchObject([{ outcome: 'pending', related: [id] }]);
	expect((await learning(root)).filter((i) => i.knowledge)).toMatchObject([
		{ id, tasks: ['PJ-1', 'PJ-2'], knowledge: { boundary: '仅限结算' } },
	]);
});

it('keeps module knowledge scoped to the requested business and verification methods exclusive to verify', async () => {
	await enable();
	const sources = [await sourceFor('PJ-1')];
	const draft = { ...ruleDraft, sources, module: 'symbol-list', rule: 'Drawer 保存后刷新' };
	await distill(root, [draft]);
	const only = (await learning(root)).find((i) => i.knowledge)!;
	await setLessonStatus(root, only.id, 'approved', only.revision);
	expect(
		(await recall(root, { ...input, files: ['src/email-servers/index.ts'], query: '参考 Symbol List' }))?.selected
	).toEqual([]);
	await distill(root, [
		{ ...draft, module: 'email-servers' },
		{ ...draft, category: '验证', rule: 'Drawer 截图核对' },
	]);
	const candidates = (await learning(root)).filter((i) => i.knowledge);
	expect(candidates).toHaveLength(3);
	for (const item of candidates.filter((i) => i.id !== only.id))
		await setLessonStatus(root, item.id, 'approved', item.revision);
	const business = candidates.find((i) => i.knowledge?.category === '业务' && i.knowledge.module === 'symbol-list')!;
	expect((await recall(root, input))?.selected).toEqual([]);
	expect((await recall(root, { ...input, files: ['src/symbol-list-extra/index.ts'] }))?.selected).toEqual([]);
	const email = candidates.find((i) => i.knowledge?.module === 'email-servers')!;
	const issue = {
		key: 'PJ-2',
		summary: 'Email Servers 编辑，参考 Symbol List 的布局',
		labels: [],
		acceptanceCriteria: [],
		links: [],
	};
	const plan = {
		steps: ['email-servers', 'symbol-list'].map((module, i) => ({
			id: i + 1,
			title: module,
			description: '',
			expectedFiles: ['src/' + module + '/index.ts'],
		})),
	} as ExecutionPlan;
	const brief = async (role: 'coding' | 'verify') =>
		(await selectMemory(root, issue, {} as ProgressState, { role, stepId: 1 }, plan)).lessons.map((l) => l.id);
	expect(await brief('coding')).toEqual([email.id]);
	expect((await brief('verify')).sort()).toEqual(candidates.map((c) => c.id).sort());
	for (const files of [['src/shared/layout.ts'], ['src/email-servers/index.ts', 'src/symbol-list/index.ts']]) {
		expect((await recall(root, { ...input, files, query: issue.summary }))?.selected).toHaveLength(2);
	}
	expect(
		(await recall(root, { ...input, files: ['src/modules/invoices/index.ts'], query: issue.summary }))?.selected
	).toEqual([]);
	const scoped = { ...input, files: ['src/view/symbol-list/index.ts'] };
	expect((await recall(root, scoped))?.selected.map((i) => i.id)).toEqual([business.id]);
	expect((await recall(root, { ...input, query: 'Symbol List' }))?.selected.map((i) => i.id)).toEqual([business.id]);
	expect((await recall(root, { ...scoped, role: 'verify' }))?.selected).toHaveLength(2);
	expect((await recall(root, { ...scoped, role: 'branch-review' }))?.selected.map((i) => i.id)).toEqual([
		business.id,
	]);
	expect((await recall(root, { ...scoped, task: 'PJ-1' }))?.selected).toEqual([]);
});
