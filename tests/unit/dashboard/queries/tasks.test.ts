import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, it } from 'vitest';
import { changeTodo, TodoConflict } from '../../../../src/application/commands/change-todo.js';
import { deleteTask, TaskDeleteConflict } from '../../../../src/application/commands/delete-task.js';
import { dashboardQueries } from '../../../../src/application/queries/dashboard.js';
import { dashboardRoot, taskWorkspaces } from '../../../../src/application/queries/task-workspaces.js';
import { hash } from '../../../../src/core/portable/artifacts.js';
import { coding } from '../../../helpers/role-brief.js';
import { dashboardFixture, key } from '../helpers/fixture.js';

it('resolves a unique task from anywhere and disambiguates duplicate IDs by workspace', async () => {
	const { cwd, project } = await dashboardFixture();
	expect(await taskWorkspaces()).toEqual([]);
	const a = await project('a', { sensitiveRequirements: ['权限变更'] });
	expect(await dashboardRoot(cwd, key)).toBe(a.root);
	const b = await project('b', {
		status: 'failed',
		statusHistory: [{ status: 'failed', at: '2026-02-01T00:00:00Z' }],
	});
	await expect(dashboardRoot(cwd, key)).rejects.toThrow('请指定');
	expect(await dashboardRoot(a.root, key)).toBe(a.root);
	expect(await dashboardRoot(a.root, key, b.workspace)).toBe(b.root);
	await expect(dashboardRoot(cwd, undefined, b.workspace)).rejects.toThrow('requires');
	await expect(taskWorkspaces('bad')).rejects.toThrow('Invalid Jira key');
	const overview = await (await dashboardQueries(cwd)).overview();
	expect(overview.tasks.map((t) => t.project)).toEqual(['b', 'a']);
	expect(overview.counts).toEqual({ running: 0, pending: 1, blocked: 1, ready: 0 });
	expect((await (await dashboardQueries(a.root, true)).get(key)).task.availableActions).toEqual([
		'approve',
		'request-changes',
	]);
});

it('skips mismatched workspace records and recovers after the record is repaired', async () => {
	const { cwd, project } = await dashboardFixture();
	const { queries, taskStore, progress, root } = await project('a', { targetRoot: cwd });
	await expect(dashboardRoot(cwd, key)).rejects.toThrow('找不到');
	expect(await queries.projectTasks()).toEqual({ tasks: [], unreadable: ['a / PJ-1'] });
	await taskStore.saveProgress(key, { ...progress, targetRoot: root, runId: 'bad/id' });
	expect(await queries.run(key)).toBeNull();
	await expect(queries.get(key)).rejects.toThrow('Invalid run');
	await taskStore.saveProgress(key, { ...progress, targetRoot: root });
	expect(await queries.run(key)).toBe('run1');
	expect((await queries.get(key)).task.title).toBe('a');
});

it('shares only pending reads and degrades independently on corrupt optional records', async () => {
	const { project } = await dashboardFixture();
	const { queries, dir } = await project('a');
	const pending = queries.get(key);
	expect(queries.get(key)).toBe(pending);
	const { task } = await pending;
	expect(task.pendingTodos).toBe(1);
	for (const file of ['host-usage.json', 'todo-archive.json']) await fs.writeFile(path.join(dir, file), '{');
	const next = await queries.get(key);
	expect(next.task.revision).not.toBe(task.revision);
	expect(next.task.todos).toEqual([]);
	expect(next.task.warnings).toEqual([expect.stringContaining('工具使用'), expect.stringContaining('待办记录')]);
});

it('limits evidence to published files and detects changes after listing', async () => {
	const { project } = await dashboardFixture();
	const { queries, dir } = await project('password=hidden');
	const report = path.join(dir, 'reports/check.md');
	await fs.outputFile(report, 'Bearer hidden');
	await fs.outputFile(path.join(dir, 'reports/pr.md'), 'draft');
	await fs.outputFile(path.join(dir, 'screenshots/test.png'), 'invalid');
	await fs.symlink(report, path.join(dir, 'reports/link.md'));
	const { task, artifact } = await queries.get(key);
	expect(task.title).toBe('password=[redacted]');
	expect(task.artifacts.map((a) => a.name).sort()).toEqual(['reports/check.md', 'screenshots/test.png']);
	const id = task.artifacts.find((a) => a.name.endsWith('.md'))!.id;
	expect((await artifact(id)).bytes.toString()).toBe('Bearer [redacted]');
	await expect(artifact('unknown')).rejects.toThrow('Unknown evidence');
	await expect(artifact(task.artifacts.find((a) => a.name.endsWith('.png'))!.id)).rejects.toThrow(
		'Unsupported evidence'
	);
	await fs.appendFile(report, ' updated');
	await expect(artifact(id)).rejects.toThrow('Artifact changed');
});

it('archives and reopens a TODO only against its current snapshot', async () => {
	const { project } = await dashboardFixture();
	const { queries, workspace, dir, taskStore } = await project('a');
	const plan = (await taskStore.loadPlan(key))!;
	plan.spec!.deviations![0]!.observed = 'token=fixture';
	await taskStore.savePlan(key, plan);
	const { task } = await queries.get(key);
	expect(task.todos[0]!.observed).toBe('token=[redacted]');
	const input = {
		workspace,
		revision: task.revision,
		runId: 'run1',
		requestId: randomUUID(),
		token: task.todos[0]!.token,
		done: true,
	};
	await expect(changeTodo(key, { ...input, runId: 'old' })).rejects.toThrow(TodoConflict);
	await changeTodo(key, input);
	const done = (await queries.get(key)).task;
	expect(done.todos[0]!.observed).toBe('token=[redacted]');
	expect((await fs.readJson(path.join(dir, 'todo-archive.json'))).items[0].observed).toBe('token=fixture');
	expect(done.todos[0]?.completion?.by).toBe('human');
	await expect(changeTodo(key, { ...input, done: false })).rejects.toThrow(TodoConflict);
	await changeTodo(key, { ...input, revision: done.revision, done: false });
	expect((await queries.get(key)).task.pendingTodos).toBe(1);
});

it('refuses active and stale deletions and removes only the selected task', async () => {
	const { project } = await dashboardFixture();
	const { queries, workspace, stateRoot, dir } = await project('a');
	const other = await project('b');
	const memory = path.join(stateRoot, 'memory/keep');
	await fs.outputFile(memory, 'keep');
	const input = { workspace, revision: (await queries.get(key)).task.revision, runId: 'run1' };
	const active = path.join(dir, 'active-dispatch.json');
	await fs.writeJson(active, { attemptId: 'busy' });
	await expect(deleteTask(key, input)).rejects.toThrow('执行中的 Agent');
	await fs.unlink(active);
	await expect(deleteTask(key, { ...input, revision: 'stale' })).rejects.toThrow(TaskDeleteConflict);
	await deleteTask(key, { ...input, revision: (await queries.get(key)).task.revision });
	expect(await queries.run(key)).toBeNull();
	expect(await other.queries.run(key)).toBe('run1');
	expect(await fs.readFile(memory, 'utf8')).toBe('keep');
	await expect(deleteTask(key, input)).rejects.toThrow(TaskDeleteConflict);
});

it('links dispatched work to its receipt and rejects a mismatch with the original brief', async () => {
	const { project } = await dashboardFixture();
	const { queries, dir } = await project('a', {
		status: 'coding',
		portable: { runId: 'current', baseSha: 'base', leadSessionId: 'lead' },
	});
	const attemptId = randomUUID();
	const folder = path.join(dir, 'attempts', attemptId);
	const content = JSON.stringify({ ...coding('infra'), attemptId });
	await fs.outputFile(path.join(folder, 'brief.json'), content);
	await fs.writeJson(path.join(folder, 'dispatch.json'), {
		dispatchedAt: '2026-02-01',
		sessionId: 'worker',
		deltaPath: 'delta',
	});
	const active = path.join(dir, 'active-dispatch.json');
	await fs.writeJson(active, { attemptId });
	const { task } = await queries.get(key);
	expect(task).toMatchObject({
		canDelete: false,
		role: 'coding',
		attempts: [{ dev: 'infra', step: 1, incremental: true, sessionRef: expect.stringMatching(/^[a-f0-9]{8}$/) }],
	});
	await fs.unlink(active);
	await fs.writeJson(path.join(folder, 'receipt.json'), {
		acceptedAt: '2026-02-02',
		result: {
			contractVersion: '1.0.0',
			role: 'coding',
			jiraKey: key,
			attemptId,
			runId: 'current',
			briefHash: hash(content),
			sessionId: 'worker',
			reportPath: 'report',
			openQuestions: ['确认交互'],
			step: 1,
			verdict: 'blocked',
			changedFiles: [],
			checks: [],
			handoffPath: 'handoff',
			deviations: [{ id: 'extra', observed: '设计缺失', expected: '交互', disposition: '待确认' }],
		},
	});
	const completed = (await queries.get(key)).task;
	expect(completed).toMatchObject({ canDelete: true, displayStatus: 'Blocked', attempts: [{ notes: ['确认交互'] }] });
	expect(completed.todos).toContainEqual(expect.objectContaining({ dev: 'infra', stage: 'coding' }));
	await fs.appendFile(path.join(folder, 'brief.json'), '\n');
	await expect(queries.get(key)).rejects.toThrow('Invalid receipt');
});
