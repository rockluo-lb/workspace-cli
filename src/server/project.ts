import { z } from 'zod';
import { dashboardQueries } from '../application/queries/dashboard.js';
import { taskWorkspaces } from '../application/queries/task-workspaces.js';
import { AppError } from '../core/shared/errors.js';
import { taskEvents } from './events.js';
import { api, type RouteContext } from './routes/context.js';

type Session = Pick<RouteContext, 'app' | 'host' | 'csrf' | 'playground'>;

export async function bindProject(
	{ app, host, csrf, playground }: Session,
	cwd: string,
	key: string | undefined,
	permissions: { approvals: boolean; feedback: boolean }
) {
	const matches = key !== undefined ? await taskWorkspaces(key) : [];
	const mock =
		key?.startsWith('PLAY-') && !matches.length
			? (await playground?.playgroundTasks())?.find((t) => t.jiraKey === key)
			: undefined;
	if (key && !matches.length && !mock)
		throw new AppError('STATE_CORRUPTED', `找不到 ${key}。请检查任务 ID、项目目录和 VIBE_STATE_ROOT。`);
	let selected: ReturnType<RouteContext['project']> | undefined;
	let events: ReturnType<typeof taskEvents> | undefined;
	let closed = false;
	async function bind(root: string) {
		const queries = await dashboardQueries(root, permissions.approvals, permissions.feedback);
		if (selected || closed) return false;
		events = taskEvents(queries.tasksDir, queries.run);
		selected = { root, queries };
		return true;
	}
	const choose = matches.length > 1;
	if (choose && key) {
		// A session binds once. A second tab cannot retarget a pending confirmation.
		const allowed = new Set([api + '/session', api + '/csrf', api + '/lookup/:key', api + '/project']);
		app.addHook('onRequest', async (req, reply) => {
			const route = req.routeOptions.url;
			if (!selected && route?.startsWith(api) && !allowed.has(route))
				return reply.code(409).send({ error: '请先选择项目。' });
		});
		app.post(api + '/project', async (req, reply) => {
			if (req.headers.origin !== 'http://' + host || req.headers['x-vibe-csrf'] !== csrf)
				return reply.code(403).send();
			const parsed = z
				.strictObject({ key: z.literal(key), workspace: z.string().regex(/^[a-f0-9]{12}$/) })
				.safeParse(req.body);
			if (!parsed.success) return reply.code(400).send();
			const match = matches.find((m) => m.id === parsed.data.workspace);
			if (!match) return reply.code(404).send();
			const current = (await taskWorkspaces(key)).find((m) => m.id === match.id && m.root === match.root);
			if (selected || !current || !(await bind(current.root))) return reply.code(409).send();
			return reply.code(204).send();
		});
	} else await bind(matches[0]?.root ?? cwd);
	app.get(api + '/events', async (_req, reply) => {
		if (!events) return reply.code(409).send();
		reply.hijack();
		events.connect(reply.raw);
	});
	return {
		search: choose ? '?choose=1' : mock ? '?workspace=' + mock.workspace : '',
		project() {
			if (!selected) throw Error('Project selection required');
			return selected;
		},
		async close() {
			closed = true;
			await events?.close();
		},
	};
}
