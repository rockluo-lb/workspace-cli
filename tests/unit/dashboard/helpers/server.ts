import fs from 'fs-extra';
import path from 'node:path';
import { expect, onTestFinished } from 'vitest';
import type { Confirmation } from '../../../../src/application/commands/decision.js';
import type { Task } from '../../../../src/contracts/dashboard.js';
import { createDashboardServer } from '../../../../src/server/index.js';
import { dashboardFixture, key } from './fixture.js';

const host = '127.0.0.1:8787';
const origin = 'http://' + host;
const taskPath = '/tasks/' + key;

export async function dashboardServer(confirm?: Confirmation) {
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
