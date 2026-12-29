import fs from 'fs-extra';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { taskTodos, todoFile } from '../../../../src/application/queries/todos.js';
import { taskSection } from '../../../../src/cli/context/task.js';
import { resolveSpec } from '../../../../src/core/contracts/task-spec.js';
import { createQueryApp } from '../../../../src/core/create-app.js';
import { acceptedTask } from '../helpers/acceptance.js';
import { dashboardFixture, key } from '../helpers/fixture.js';

it('groups missing designs without duplicating advisory questions in legacy notes', async () => {
	const { cwd } = await dashboardFixture();
	const spec = resolveSpec({
		objective: '编辑',
		openQuestions: [
			{ question: '缺少设计稿，如何展示空状态？', severity: 'advisory', recommendation: '复用列表空状态' },
		],
		expectedBehavior: ['TODO(design) 空状态', '正常保存'],
		constraints: ['实现偏差：保留旧版提示'],
	});
	const todos = await taskTodos(cwd, 'run', spec, []);
	expect(todos).toMatchObject([
		{ kind: 'design-gap', disposition: '复用列表空状态' },
		{ kind: 'implementation', observed: '实现偏差：保留旧版提示' },
	]);
	expect(
		await taskTodos(cwd, 'run', resolveSpec({ objective: '编辑', constraints: ['Missing Figma'] }), [])
	).toMatchObject([{ kind: 'design-gap' }]);
	expect(await taskTodos(cwd, null, spec, [])).toEqual([]);
});

it('keeps the latest report and inherits ownership and priority from the original deviation', async () => {
	const { cwd } = await dashboardFixture();
	const original = { id: 'layout', expected: '双列', observed: '单列', disposition: '核对' };
	const spec = resolveSpec({ objective: '编辑', deviations: [{ ...original, dev: 'infra', priority: 'blocking' }] });
	const reports = [
		{ at: '2026-02-02', stage: 'verify', item: { ...original, observed: '窄屏仍为单列' } },
		{ at: '2026-02-01', stage: 'coding', item: original },
	];
	expect(await taskTodos(cwd, 'run', spec, reports)).toMatchObject([
		{ dev: 'infra', priority: 'blocking', stage: 'verify', observed: '窄屏仍为单列' },
	]);
});

it('archives the old content instead of closing a revised TODO with the same ID', async () => {
	const { cwd } = await dashboardFixture();
	const spec = (observed: string) =>
		resolveSpec({
			objective: '编辑',
			deviations: [{ id: 'layout', expected: '双列', observed, disposition: '核对' }],
		});
	const [original] = await taskTodos(cwd, 'first', spec('单列'), []);
	const completion = { at: '2026-02-02T00:00:00Z', by: 'host', note: '已修复' };
	await fs.writeJson(path.join(cwd, todoFile), { runId: 'first', items: [{ ...original, completion }] });
	expect(await taskTodos(cwd, 'first', spec('单列'), [])).toEqual([{ ...original, completion }]);
	const [live, archived] = await taskTodos(cwd, 'first', spec('三列'), []);
	expect(live?.observed).toBe('三列');
	expect(live?.completion).toBeUndefined();
	expect(archived).toEqual({ ...original, completion, historical: true });
	expect(await taskTodos(cwd, 'next', spec('单列'), [])).toEqual([
		expect.objectContaining({ observed: '单列', token: expect.not.stringMatching(original!.token) }),
	]);
});

it('rechecks blocking TODOs after completion, reopening and archive corruption', async () => {
	const { task, portable } = await acceptedTask();
	const item = { id: 'layout', expected: '双列', observed: '单列', disposition: '核对' };
	const spec = resolveSpec({
		objective: '编辑',
		deviations: [
			{ ...item, priority: 'blocking' },
			{ ...item, id: 'note' },
		],
	});
	const check = () => portable.deliveryTodoBlocker(task.p, { ...task.plan!, spec });
	const file = path.join(task.dir, todoFile);
	const [todo] = await taskTodos(task.dir, 'run1', spec, []);
	expect(await check()).toContain('layout');
	await fs.writeJson(file, {
		runId: 'run1',
		items: [{ ...todo, completion: { at: '2026-02-02T00:00:00Z', by: 'host', note: '已修复' } }],
	});
	expect(await check()).toBeUndefined();
	await fs.writeJson(file, { runId: 'run1', items: [] });
	expect(await check()).toContain('layout');
	await fs.writeFile(file, '{');
	expect(await check()).toContain('不可读');
});

it.each(['directory', 'invalid JSON'])(
	'keeps task summaries readable for a TODO archive containing %s',
	async (kind) => {
		const { project } = await dashboardFixture();
		const { root, queries, dir } = await project('checkout');
		const file = path.join(dir, todoFile);
		if (kind === 'directory') await fs.mkdir(file);
		else await fs.writeFile(file, '{');
		const { task } = await queries.get(key);
		expect(task.warnings).toContainEqual(expect.stringContaining('待办记录'));
		expect(task.todos).toEqual([]);
		const app = await createQueryApp(root);
		const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
		try {
			await expect(taskSection(app, key, 'summary')).resolves.toMatchObject({
				warnings: expect.arrayContaining([expect.stringContaining('待办记录')]),
			});
			await expect(taskSection(app, key, 'todos')).rejects.toThrow();
		} finally {
			cwd.mockRestore();
		}
	}
);
