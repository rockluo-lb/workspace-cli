import { z } from 'zod';
import { dashboardQueries } from '../../application/queries/dashboard.js';
import { playgroundDetail, playgroundTasks } from '../../application/queries/dashboard/playgrounds.js';
import { redact } from '../../application/queries/files.js';
import { dashboardRoot, taskWorkspaces } from '../../application/queries/task-workspaces.js';
import { keySchema } from '../../contracts/dashboard.js';
import { api, type RouteContext } from './context.js';
export function registerTasksRoutes({ app, root, queries }: RouteContext) {
	const sections = ['plan', 'timeline', 'attempts', 'reviews', 'acceptance'] as const;
	app.get(api + '/overview', async () => {
		const [overview, playgrounds] = await Promise.all([queries.overview(), playgroundTasks()]);
		return { ...overview, playgrounds };
	});
	app.get(api + '/tasks', async () => (await queries.overview()).tasks);
	app.get(api + '/decisions', async () => (await queries.overview()).tasks.filter((t) => t.pendingDecision));
	app.get<{ Params: { key: string } }>(api + '/lookup/:key', async (req, reply) => {
		if (!keySchema.safeParse(req.params.key).success) return reply.code(400).send();
		return (await taskWorkspaces(req.params.key)).map(({ id, name }) => ({ id, name: redact(name) }));
	});
	async function readTask(key: string, query: unknown) {
		keySchema.parse(key);
		const { workspace } = z
			.object({
				workspace: z
					.string()
					.regex(/^[a-f0-9]{12}$/)
					.optional(),
			})
			.parse(query);
		if (!workspace) return queries.get(key);
		const playground = await playgroundDetail(workspace, key);
		if (playground) return playground;
		const selected = await dashboardRoot(root, key, workspace);
		// Cross-project reads never inherit write permissions or change the session's project.
		return (await dashboardQueries(selected)).get(key);
	}
	app.get<{ Params: { key: string } }>(api + '/tasks/:key', async (req, reply) => {
		if (!keySchema.safeParse(req.params.key).success) return reply.code(404).send();
		return (await readTask(req.params.key, req.query)).task;
	});
	for (const section of sections)
		app.get<{ Params: { key: string } }>(api + '/tasks/:key/' + section, async (req) => {
			const { task } = await readTask(req.params.key, req.query);
			if (section === 'reviews') return task.attempts.filter((a) => a.role.endsWith('review'));
			return section === 'acceptance'
				? { runId: task.runId, revision: task.revision, counts: task.acceptance, matrix: task.matrix }
				: task[section];
		});
	app.get<{ Params: { key: string; id: string } }>(api + '/tasks/:key/artifacts/:id', async (req, reply) => {
		try {
			const { key, id } = req.params;
			if (!/^[a-f0-9]{64}$/.test(id)) return reply.code(404).send();
			const file = await (await readTask(key, req.query)).artifact(id);
			return reply.type(file.type).send(file.bytes);
		} catch {
			return reply.code(404).send();
		}
	});
}
