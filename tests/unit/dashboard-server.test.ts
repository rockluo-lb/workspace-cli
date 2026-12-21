import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { Confirmation } from '../../src/application/commands/decision.js';
import type { Task } from '../../src/contracts/dashboard.js';
import { createDashboardServer } from '../../src/server/index.js';
import { dashboardFixture, key } from '../helpers/dashboard-fixture.js';

const host = '127.0.0.1:8787';
const origin = 'http://' + host;
const taskPath = '/tasks/' + key;

async function setup(confirm?: Confirmation) {
	const { cwd, project } = await dashboardFixture();
	const local = await project('local', { sensitiveRequirements: ['权限变更'] });
	await fs.outputFile(path.join(cwd, 'assets/app.js'), 'app');
	await fs.outputFile(path.join(cwd, 'index.html'), 'shell');
	const { app, url, close } = await createDashboardServer(cwd, 8787, cwd, key, confirm);
	onTestFinished(close);
	const login = () =>
		app.inject({
			method: 'POST',
			url: '/api/v1/session',
			headers: { host },
			payload: { token: new URL(url).hash.slice(1) },
		});
	const session = await login();
	expect(session.statusCode).toBe(204);
	const cookie = String(session.headers['set-cookie']).split(';')[0]!;
	const get = (route: string, headers: Record<string, string> = {}) =>
		app.inject({ url: '/api/v1' + route, headers: { host, cookie, ...headers } });
	const csrf = (await get('/csrf')).json().csrf as string;
	const write = (
		route: string,
		payload: object,
		method: 'POST' | 'DELETE' = 'POST',
		headers: Record<string, string> = {}
	) =>
		app.inject({
			url: '/api/v1' + route,
			method,
			payload,
			headers: { host, cookie, origin, 'x-vibe-csrf': csrf, ...headers },
		});
	const detail = async () => (await get(taskPath)).json<Task>();
	return { app, login, session, get, write, detail, local, project };
}

it('serves the shell and bundled assets but requires a live session for data', async () => {
	const { app, session, get, login } = await setup();
	for (const [url, body] of [
		['/', 'shell'],
		['/assets/app.js', 'app'],
	] as const) {
		const response = await app.inject({ url, headers: { host } });
		expect(response.body).toBe(body);
		expect(response.headers['cache-control']).toBe('no-store');
	}
	expect((await app.inject({ url: '/assets/missing.js', headers: { host } })).statusCode).toBe(404);
	expect(session.headers['set-cookie']).toContain('HttpOnly; SameSite=Strict');
	expect((await login()).statusCode).toBe(401);
	expect((await get('/overview', { cookie: '' })).statusCode).toBe(401);
	const rejected: Record<string, string>[] = [
		{ host: 'localhost' },
		{ origin: 'http://example.invalid' },
		{ 'sec-fetch-site': 'cross-site' },
	];
	for (const headers of rejected) expect((await get('/overview', headers)).statusCode).toBe(403);
	const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600001);
	try {
		expect((await get('/overview')).statusCode).toBe(401);
	} finally {
		now.mockRestore();
	}
});

it('keeps approval permissions local when reading another project with the same key', async () => {
	const confirm = vi.fn(async () => true);
	const { get, write, project, detail, local } = await setup(confirm);
	const other = await project('other', { sensitiveRequirements: ['权限变更'] });
	expect((await get('/lookup/' + key)).json()).toContainEqual({ id: other.workspace, name: 'other' });
	for (const path of ['/tasks', '/decisions']) expect((await get(path)).json()).toHaveLength(2);
	expect((await get(taskPath + '?workspace=' + other.workspace)).json()).toMatchObject({
		title: 'other',
		availableActions: [],
	});
	expect((await detail()).availableActions).toContain('approve');
	expect((await write(taskPath + '/decisions/approve?workspace=' + other.workspace, {})).statusCode).toBe(403);
	expect(confirm).not.toHaveBeenCalled();
	expect((await get(taskPath + '/plan')).json()).toMatchObject({ summary: '编辑' });
	expect((await get(taskPath + '/acceptance')).json()).toMatchObject({ matrix: [], runId: 'run1' });
	await fs.outputFile(path.join(local.dir, 'reports/test.md'), 'token=hidden');
	const { artifacts } = await detail();
	expect((await get(taskPath + '/artifacts/' + artifacts[0]!.id)).body).toBe('token=[redacted]');
	expect((await get(taskPath + '/artifacts/invalid')).statusCode).toBe(404);
	const missing = await get('/tasks/PJ-99');
	expect(missing.statusCode).toBe(503);
	expect(missing.body).not.toContain(local.root);
});

it('validates write requests and rejects stale revisions after a TODO change', async () => {
	const { detail, local, write, get, project } = await setup();
	const task = await detail();
	const remove = { runId: task.runId, revision: task.revision, workspace: local.workspace };
	const todo = { ...remove, requestId: randomUUID(), token: task.todos[0]!.token, done: true };
	expect((await write(taskPath + '/decisions/approve', {})).statusCode).toBe(404);
	for (const [route, method] of [
		[taskPath, 'DELETE'],
		[taskPath + '/delete', 'POST'],
		[taskPath + '/todos', 'POST'],
		['/memory/skills', 'POST'],
	] as const) {
		expect((await write(route, {}, method, { 'x-vibe-csrf': '' })).statusCode).toBe(403);
		expect((await write(route, {}, method)).statusCode).toBe(400);
	}
	expect((await write(taskPath + '/todos', todo)).statusCode).toBe(204);
	expect((await write(taskPath + '/todos', todo)).statusCode).toBe(409);
	expect((await write(taskPath, remove, 'DELETE')).statusCode).toBe(409);
	expect((await write(taskPath + '/delete', remove)).statusCode).toBe(409);
	const current = await detail();
	expect(current.pendingTodos).toBe(0);
	expect((await write(taskPath, { ...remove, revision: current.revision }, 'DELETE')).statusCode).toBe(204);
	const other = await project('other', { sensitiveRequirements: ['权限变更'] });
	const [summary] = (await get('/tasks')).json();
	expect(summary.workspace).toBe(other.workspace);
	const selected = { workspace: summary.workspace, runId: summary.runId, revision: summary.revision };
	expect((await write(taskPath + '/delete', selected, 'POST', { origin: 'null' })).statusCode).toBe(403);
	expect((await write(taskPath + '/delete', selected)).statusCode).toBe(204);
	expect((await get('/tasks')).json()).toEqual([]);
});

it.each(['approve', 'request-changes'])('confirms %s once and detects conflicting retries', async (action) => {
	const confirm = vi.fn(async () => true);
	const { detail, write, local } = await setup(confirm);
	const task = await detail();
	const route = taskPath + '/decisions/' + action;
	const request = {
		requestId: randomUUID(),
		revision: task.revision,
		runId: task.runId,
		digest: task.pendingDecision!.digest,
		reason: '已核对范围',
	};
	expect((await write(route, {})).statusCode).toBe(400);
	for (let attempt = 0; attempt < 2; attempt++) expect((await write(route, request)).statusCode).toBe(204);
	expect(confirm).toHaveBeenCalledTimes(1);
	const state = await local.taskStore.loadProgress(key);
	expect(action === 'approve' ? state?.human?.approvals : state?.human?.changes).toHaveLength(1);
	expect((await write(route, { ...request, reason: '重新提交' })).statusCode).toBe(409);
});

it('rechecks the task after confirmation and leaves cancelled decisions pending', async () => {
	const confirm = vi.fn(async () => false);
	const { detail, write, local } = await setup(confirm);
	const task = await detail();
	const route = taskPath + '/decisions/approve';
	const request = {
		requestId: randomUUID(),
		revision: task.revision,
		runId: task.runId,
		digest: task.pendingDecision!.digest,
		reason: '确认范围',
	};
	expect((await write(route, request)).statusCode).toBe(403);
	confirm.mockImplementationOnce(async () => {
		await local.taskStore.saveProgress(key, { ...local.progress, sensitiveRequirements: ['新范围'] });
		return true;
	});
	expect((await write(route, request)).statusCode).toBe(409);
	expect((await detail()).pendingDecision?.digest).not.toBe(request.digest);
});

it('rejects client-selected memory roots and invalid skill references', async () => {
	const { get, write } = await setup();
	const preview = { query: '编辑', role: 'coding', profile: 'standard', files: [] };
	expect((await write('/memory/recall', { ...preview, root: 'other' })).statusCode).toBe(400);
	expect((await get('/memory/skills/invalid%20name')).statusCode).toBe(400);
	expect((await get('/memory/skills/links/bad/bad')).statusCode).toBe(400);
	expect((await write('/memory/skills?workspace=other', {})).statusCode).toBe(403);
});
