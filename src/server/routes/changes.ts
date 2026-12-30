import { type FastifyReply, type FastifyRequest } from 'fastify';
import { changeTodo, TodoConflict } from '../../application/commands/change-todo.js';
import {
	dashboardCommands,
	DecisionError,
	type Confirmation,
	type DashboardRequest,
} from '../../application/commands/decision.js';
import { deleteTask, TaskDeleteConflict } from '../../application/commands/delete-task.js';
import {
	decisionAction,
	decisionInput,
	deleteTaskInput,
	feedbackInput,
	fixInput,
	keySchema,
	todoInput,
} from '../../contracts/dashboard.js';
import { WorkspaceBusy } from '../../core/state/write-lock.js';
import { api, type RouteContext } from './context.js';
export function registerChangesRoutes(
	{ app, host, csrf, project }: RouteContext,
	permissions: { approvals: boolean; feedback: boolean },
	shutdown: AbortSignal,
	confirm?: Confirmation
) {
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
		const authorize = confirm;
		let submit: ReturnType<typeof dashboardCommands> | undefined;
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
				const signal = AbortSignal.any([shutdown, disconnected.signal, AbortSignal.timeout(90000)]);
				try {
					submit ??= dashboardCommands(project().root, permissions, authorize);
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
}
