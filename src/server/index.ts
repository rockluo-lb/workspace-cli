import Fastify from 'fastify';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Confirmation } from '../application/commands/decision.js';
import { dashboardQueries } from '../application/queries/dashboard.js';
import { dashboardRoot } from '../application/queries/task-workspaces.js';
import { AppError } from '../core/shared/errors.js';
import { taskEvents } from './events.js';
import { registerChangesRoutes } from './routes/changes.js';
import { api } from './routes/context.js';
import { registerMemoryRoutes } from './routes/memory.js';
import { registerSkillsRoutes } from './routes/skills.js';
import { registerTasksRoutes } from './routes/tasks.js';
import { registerSession } from './session.js';

interface DashboardOptions {
	approvals: boolean;
	feedback: boolean;
	dev?: boolean;
}

export async function startDashboard(
	cwd: string,
	port: number,
	key?: string,
	confirm?: Confirmation,
	options?: DashboardOptions,
	workspace?: string
) {
	const dist = fileURLToPath(
		new URL(import.meta.url.endsWith('.ts') ? '../../dist/dashboard/' : '../../dashboard/', import.meta.url)
	);
	const { app, url, close } = await createDashboardServer(cwd, port, dist, key, confirm, options, workspace);
	try {
		await app.listen({ host: '127.0.0.1', port });
	} catch (error) {
		await close();
		if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE')
			throw new AppError(
				'CAPABILITY_UNAVAILABLE',
				'Port ' + port + ' is in use. Try vibe dashboard --port ' + (port === 65535 ? 8787 : port + 1)
			);
		throw error;
	}
	return { url, close };
}

export async function createDashboardServer(
	cwd: string,
	port: number,
	dist: string,
	key?: string,
	confirm?: Confirmation,
	options: DashboardOptions = { approvals: !!confirm, feedback: false },
	workspace?: string
) {
	const { dev, ...permissions } = options;
	const playground = dev ? await import('../application/queries/dashboard/playgrounds.js') : undefined;
	// A Mock deep link selects a read-only view, never the server's write target.
	const mockWorkspace = await playground?.playgroundWorkspace(key, workspace);
	const root = mockWorkspace ? cwd : await dashboardRoot(cwd, key, workspace);
	const host = '127.0.0.1:' + port;
	const queries = await dashboardQueries(root, !!confirm && permissions.approvals, !!confirm && permissions.feedback);
	const html = await readFile(path.join(dist, 'index.html')).catch(() => {
		throw new AppError('CAPABILITY_UNAVAILABLE', 'Missing dashboard. Run pnpm build:dashboard.');
	});
	const assets = await readdir(path.join(dist, 'assets'));
	const app = Fastify({ logger: false, bodyLimit: 4096, forceCloseConnections: true });
	const session = registerSession(app, host, port);
	const shutdown = new AbortController();
	const events = taskEvents(queries.tasksDir, queries.run);
	app.setErrorHandler((_error, _req, reply) => reply.code(503).send({ error: '暂时无法读取，请稍后重试。' }));
	app.setNotFoundHandler((_req, reply) => reply.code(404).send());
	app.get(api + '/events', async (_req, reply) => {
		reply.hijack();
		events.connect(reply.raw);
	});

	const context = { app, host, root, csrf: session.csrf, queries, playground };
	registerTasksRoutes(context);
	registerChangesRoutes(context, permissions, shutdown.signal, confirm);
	registerSkillsRoutes(context);
	registerMemoryRoutes(context);
	app.get<{ Params: { file: string } }>('/assets/:file', async (req, reply) => {
		const file = req.params.file;
		if (!assets.includes(file) || !/(\.js|\.css)$/.test(file)) return reply.code(404).send();
		return reply
			.type(file.endsWith('.js') ? 'text/javascript' : 'text/css')
			.send(await readFile(path.join(dist, 'assets', file)));
	});
	for (const route of ['/', '/decisions', '/acceptance', '/memory', '/tasks/:key'])
		app.get(route, async (_req, reply) => reply.type('text/html; charset=utf-8').send(html));
	async function close() {
		shutdown.abort();
		session.revoke();
		await events.close();
		await app.close();
	}
	const target = key ? '/tasks/' + key : '/';
	const search = mockWorkspace ? '?workspace=' + mockWorkspace : '';
	return { app, url: 'http://' + host + target + search + '#' + session.token, close };
}
