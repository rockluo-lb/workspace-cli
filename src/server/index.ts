import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { changeTodo, TodoConflict } from '../application/commands/change-todo.js';
import {
	dashboardCommands,
	DecisionError,
	type Confirmation,
	type DashboardRequest,
} from '../application/commands/decision.js';
import { deleteTask, TaskDeleteConflict } from '../application/commands/delete-task.js';
import { dashboardQueries } from '../application/queries/dashboard.js';
import { redact } from '../application/queries/files.js';
import { dashboardRoot, taskWorkspaces } from '../application/queries/task-workspaces.js';
import {
	decisionAction,
	decisionInput,
	deleteTaskInput,
	feedbackInput,
	fixInput,
	keySchema,
	todoInput,
} from '../contracts/dashboard.js';
import { memoryDecision } from '../contracts/memory-decision.js';
import { recallRequest, recallResult } from '../contracts/recall.js';
import { linkParams, skillChange, skillName } from '../contracts/user-skills.js';
import { learning, reviseLearning, setLessonStatus } from '../core/memory/backend.js';
import { palaceStatus } from '../core/memory/palace.js';
import { preferences, resolveProposal, undoPreference } from '../core/memory/preferences.js';
import { recall } from '../core/memory/retrieval.js';
import { changeSkill, listSkills, readLinkedSkill, readSkill, SkillConflict } from '../core/memory/user-skills.js';
import { AppError } from '../core/shared/errors.js';
import { workspaceId } from '../core/shared/state-paths.js';
import { WorkspaceBusy } from '../core/state/write-lock.js';
import { taskEvents } from './events.js';

const secret = () => randomBytes(32).toString('hex');
const sections = ['plan', 'timeline', 'attempts', 'reviews', 'acceptance'] as const;
const api = '/api/v1';
export async function startDashboard(
	cwd: string,
	port: number,
	key?: string,
	confirm?: Confirmation,
	permissions?: { approvals: boolean; feedback: boolean },
	workspace?: string
) {
	const dist = fileURLToPath(
		new URL(import.meta.url.endsWith('.ts') ? '../../dist/dashboard/' : '../../dashboard/', import.meta.url)
	);
	const { app, url, close } = await createDashboardServer(cwd, port, dist, key, confirm, permissions, workspace);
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
	permissions = { approvals: !!confirm, feedback: false },
	workspace?: string
) {
	const root = await dashboardRoot(cwd, key, workspace);
	const host = '127.0.0.1:' + port;
	const queries = await dashboardQueries(root, !!confirm && permissions.approvals, !!confirm && permissions.feedback);
	const html = await readFile(path.join(dist, 'index.html')).catch(() => {
		throw new AppError('CAPABILITY_UNAVAILABLE', 'Missing dashboard. Run pnpm build:dashboard.');
	});
	const assets = await readdir(path.join(dist, 'assets'));
	const app = Fastify({ logger: false, bodyLimit: 4096, forceCloseConnections: true });
	let token = secret();
	const session = secret();
	const cookie = 'vibe_' + port + '=' + session;
	let expires = 0;
	const shutdown = new AbortController();
	const events = taskEvents(queries.tasksDir, queries.run, () => expires);
	app.addHook('onRequest', async (req, reply) => {
		reply.headers({
			'Cache-Control': 'no-store',
			'Referrer-Policy': 'no-referrer',
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy':
				"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		});
		if (
			req.headers.host !== host ||
			(req.headers.origin !== undefined && req.headers.origin !== 'http://' + host) ||
			['same-site', 'cross-site'].includes(String(req.headers['sec-fetch-site']))
		)
			return reply.code(403).send();
		if (
			req.routeOptions.url?.startsWith(api) &&
			req.routeOptions.url !== api + '/session' &&
			(expires <= Date.now() || !req.headers.cookie?.split(/;\s*/).includes(cookie))
		)
			return reply.code(401).send();
	});
	app.setErrorHandler((_error, _req, reply) => reply.code(503).send({ error: '暂时无法读取，请稍后重试。' }));
	app.setNotFoundHandler((_req, reply) => reply.code(404).send());
	app.post(api + '/session', async (req, reply) => {
		if (!token || !z.object({ token: z.literal(token) }).safeParse(req.body).success) return reply.code(401).send();
		token = '';
		expires = Date.now() + 3600000;
		return reply
			.header('Set-Cookie', cookie + '; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=3600')
			.code(204)
			.send();
	});
	const csrf = secret();
	app.get(api + '/csrf', async () => ({ csrf }));
	app.post<{ Params: { key: string } }>(api + '/tasks/:key/todos', async (req, reply) => {
		if (req.headers.origin !== 'http://' + host || req.headers['x-vibe-csrf'] !== csrf)
			return reply.code(403).send();
		const input = todoInput.safeParse(req.body);
		if (!input.success || !keySchema.safeParse(req.params.key).success || Object.keys(req.query as object).length)
			return reply.code(400).send({ error: '待办参数不完整，请刷新。' });
		try {
			await changeTodo(req.params.key, input.data);
			return reply.code(204).send();
		} catch (error) {
			if (error instanceof TodoConflict || error instanceof WorkspaceBusy)
				return reply.code(409).send({ error: '任务已变化或正在更新，请刷新后重试。' });
			return reply.code(503).send({ error: '待办未能保存，请检查本地记录。' });
		}
	});
	async function removeTask(req: FastifyRequest<{ Params: { key: string } }>, reply: FastifyReply) {
		if (req.headers.origin !== 'http://' + host || req.headers['x-vibe-csrf'] !== csrf)
			return reply.code(403).send();
		const input = deleteTaskInput.safeParse(req.body);
		if (!input.success || !keySchema.safeParse(req.params.key).success || Object.keys(req.query as object).length)
			return reply.code(400).send({ error: '任务参数不完整，请刷新后重试。' });
		try {
			await deleteTask(req.params.key, input.data);
			return reply.code(204).send();
		} catch (error) {
			if (error instanceof TaskDeleteConflict) return reply.code(409).send({ error: error.message });
			if (error instanceof WorkspaceBusy) return reply.code(409).send({ error: '任务正在更新，请稍后重试。' });
			return reply.code(503).send({ error: '删除未完成，请检查本地任务目录权限并刷新列表。' });
		}
	}
	app.post(api + '/tasks/:key/delete', removeTask);
	app.delete(api + '/tasks/:key', removeTask);
	if (confirm) {
		const submit = dashboardCommands(root, queries, confirm);
		function register(route: string, parse: (body: unknown) => DashboardRequest) {
			app.post<{ Params: { key: string } }>(api + '/tasks/:key/' + route, async (req, reply) => {
				if (
					Object.hasOwn(req.query as object, 'workspace') ||
					req.headers.origin !== 'http://' + host ||
					req.headers['x-vibe-csrf'] !== csrf
				)
					return reply.code(403).send();
				if (!keySchema.safeParse(req.params.key).success) return reply.code(400).send();
				let submission: DashboardRequest;
				try {
					submission = parse(req.body);
				} catch {
					return reply.code(400).send();
				}
				const disconnected = new AbortController();
				const cancel = () => disconnected.abort();
				reply.raw.once('close', cancel);
				const signal = AbortSignal.any([
					shutdown.signal,
					disconnected.signal,
					AbortSignal.timeout(Math.max(0, Math.min(90000, expires - Date.now()))),
				]);
				try {
					await submit(req.params.key, submission, signal);
					return reply.code(204).send();
				} catch (error) {
					if (error instanceof DecisionError) return reply.code(error.status).send({ error: error.message });
					if (error instanceof WorkspaceBusy)
						return reply.code(409).send({ error: '工作区正在更新，请稍后刷新。' });
					throw error;
				} finally {
					reply.raw.off('close', cancel);
				}
			});
		}
		if (permissions.approvals)
			for (const action of decisionAction.options)
				register('decisions/' + action, (body) => ({ action, input: decisionInput.parse(body) }));
		if (permissions.feedback) {
			register('feedback', (body) => ({ action: 'feedback', input: feedbackInput.parse(body) }));
			register('fixes', (body) => ({ action: 'fixes', input: fixInput.parse(body) }));
		}
	}
	app.get(api + '/events', async (_req, reply) => {
		reply.hijack();
		events.connect(reply.raw);
	});
	const skills = api + '/memory/skills';
	app.get(skills, () => listSkills(root));
	app.get(skills + '/links/:id/:key', async (req, reply) => {
		const parsed = linkParams.safeParse(req.params);
		if (!parsed.success) return reply.code(400).send();
		return reply
			.type('text/plain; charset=utf-8')
			.send(await readLinkedSkill(root, parsed.data.id, parsed.data.key));
	});
	app.get<{ Params: { name: string } }>(skills + '/:name', async (req, reply) => {
		const name = skillName.safeParse(req.params.name);
		if (!name.success) return reply.code(400).send();
		return readSkill(root, name.data);
	});
	app.post(skills, { bodyLimit: 512 * 1024 }, async (req, reply) => {
		if (
			Object.hasOwn(req.query as object, 'workspace') ||
			req.headers.origin !== 'http://' + host ||
			req.headers['x-vibe-csrf'] !== csrf
		)
			return reply.code(403).send();
		const input = skillChange.safeParse(req.body);
		if (!input.success) return reply.code(400).send({ error: '请检查名称和内容格式。' });
		try {
			await changeSkill(root, input.data);
			return reply.code(204).send();
		} catch (error) {
			if (error instanceof SkillConflict) return reply.code(409).send({ error: error.message });
			throw error;
		}
	});
	async function memoryProject(query: unknown) {
		const { workspace } = z.object({ workspace: z.string().optional() }).parse(query);
		const projects = await taskWorkspaces();
		const local = { root, id: workspaceId(root), name: path.basename(root) };
		const fallback = projects.length === 1 ? projects[0]! : local;
		if (!projects.some((p) => p.id === local.id)) projects.push(local);
		const selected = workspace ? projects.find((p) => p.id === workspace) : fallback;
		if (!selected) return;
		return { root: selected.root, projects: projects.map(({ id, name }) => ({ id, name: redact(name) })) };
	}
	app.post(api + '/memory/decisions', async (req, reply) => {
		if (
			req.headers.origin !== 'http://' + host ||
			req.headers['x-vibe-csrf'] !== csrf ||
			Object.keys(req.query as object).length
		)
			return reply.code(403).send();
		const parsed = memoryDecision.safeParse(req.body);
		if (!parsed.success) return reply.code(400).send();
		const input = parsed.data;
		const selected = await memoryProject({ workspace: input.workspace });
		if (!selected) return reply.code(404).send();
		const { root } = selected;
		try {
			switch (input.type) {
				case 'lesson':
					await setLessonStatus(root, input.id, input.status, input.revision);
					break;
				case 'correction':
					await reviseLearning(root, input.revision, input.action);
					break;
				case 'preference':
					await resolveProposal(root, input.revision, input.choice);
					break;
				case 'undoPreference':
					await undoPreference(root, input.revision);
					break;
			}
			return reply.code(204).send();
		} catch {
			return reply.code(409).send({ error: '未能保存决策，请核对最新记录和项目库状态。' });
		}
	});
	app.post(api + '/memory/recall', async (req, reply) => {
		if (req.headers.origin !== 'http://' + host) return reply.code(403).send();
		const parsed = recallRequest.safeParse(req.body);
		if (!parsed.success) return reply.code(400).send();
		const selected = await memoryProject(req.query);
		if (!selected) return reply.code(404).send();
		const result = await recall(selected.root, parsed.data);
		if (!result) return reply.code(409).send();
		return recallResult.parse({
			...result,
			selected: result.selected.map((row) => ({ ...row, text: redact(row.text), id: redact(row.id) })),
		});
	});
	app.get(api + '/memory', async (req, reply) => {
		try {
			const selected = await memoryProject(req.query);
			if (!selected) return reply.code(404).send();
			const { root, projects } = selected;
			const view = await palaceStatus(root);
			const review = view.driver && view.mode === 'active' ? await preferences(root) : undefined;
			const insights = review
				? (await learning(root)).map((item) => ({
						...item,
						id: redact(item.id),
						text: redact(item.text),
						suggestion: item.suggestion && redact(item.suggestion),
						tasks: item.tasks.map(redact),
						sources: item.sources.map(redact),
						blocked: item.blocked.map(redact),
						history: item.history.map((e) => ({
							...e,
							id: redact(e.id),
							source: redact(e.source),
							task: redact(e.task),
							detail: redact(e.detail),
						})),
					}))
				: undefined;
			if (review) {
				for (const row of [
					...review.pending,
					...review.history,
					...review.pending.flatMap((item) => item.previous),
				]) {
					row.value = redact(row.value);
					row.sources = row.sources.map(redact);
				}
			}
			return {
				...view,
				projects,
				guidance: view.guidance && {
					...view.guidance,
					sources: view.guidance.sources.map((item) => ({
						...item,
						file: redact(item.file),
						description: item.description && redact(item.description).slice(0, 240),
					})),
				},
				insights,
				review,
				sample: view.sample.map((row) => ({
					...row,
					id: redact(row.id),
					text: redact(row.text).slice(0, 320),
				})),
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : '';
			const reason = /busy|locked/i.test(message)
				? '记忆库正忙，请稍后刷新。'
				: /private|permission|shared|EACCES/.test(message)
					? '请检查状态目录的所有者与访问权限。'
					: '记忆库或旧数据不可读，请运行 vibe memory status 检查。';
			return reply.code(503).send({ reason });
		}
	});
	app.get(api + '/overview', () => queries.overview());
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
		token = '';
		expires = 0;
		await events.close();
		await app.close();
	}
	return { app, url: 'http://' + host + (key ? '/tasks/' + key : '/') + '#' + token, close };
}
