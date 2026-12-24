import { randomUUID } from 'node:crypto';
import { hostCommand, hostConnect, type HostView } from '../../contracts/host.js';
import { workspaceId } from '../../core/shared/state-paths.js';
import { WorkspaceBusy } from '../../core/state/write-lock.js';
import { openController } from '../host/controller.js';
import { HostConnectionError } from '../host/session.js';
import { api, type RouteContext } from './context.js';

export function registerHost({ app, root, csrf, host }: RouteContext, expires: () => number, enabled: boolean) {
	let session: ReturnType<typeof openController> | undefined;
	let binding: string | undefined;
	let timer: NodeJS.Timeout | undefined;
	let end: (() => void) | undefined;
	async function close() {
		const current = session;
		binding = undefined;
		clearTimeout(timer);
		end?.();
		try {
			await (await current)?.close();
		} finally {
			if (session === current) session = undefined;
		}
	}
	const url = api + '/host';
	app.get(url, async () => ({ enabled, canEnable: true, busy: !!session }));
	app.post(url + '/enable', async (req, reply) => {
		if (req.headers.origin !== 'http://' + host || req.headers['x-vibe-csrf'] !== csrf)
			return reply.code(403).send();
		if (req.body !== true || Object.keys(req.query as object).length) return reply.code(400).send();
		enabled = true;
		return reply.code(204).send();
	});
	app.post(url + '/connect', async (req, reply) => {
		if (req.headers.origin !== 'http://' + host || req.headers['x-vibe-csrf'] !== csrf)
			return reply.code(403).send();
		if (!enabled) return reply.code(403).send({ error: '请先在工作台开启托管。' });
		const input = hostConnect.safeParse(req.body);
		if (!input.success || Object.keys(req.query as object).length) return reply.code(400).send();
		const takeover = input.data.takeover;
		if (takeover && takeover.workspace !== workspaceId(root)) return reply.code(403).send();
		if (session) return reply.code(409).send({ error: '当前服务已托管其他会话，请先结束托管。' });
		const current = (session = openController(root, input.data.key, takeover?.runId));
		try {
			await current;
			if (current !== session || req.raw.aborted || reply.raw.destroyed || Date.now() >= expires()) throw Error();
			binding = randomUUID();
			timer = setTimeout(() => void close().catch(() => {}), expires() - Date.now());
			return { binding };
		} catch (error) {
			if (current === session) await close().catch(() => {});
			return reply.code(409).send({
				error:
					error instanceof HostConnectionError
						? error.message
						: error instanceof WorkspaceBusy
							? '任务正由其他会话控制或写入，请稍后重试。'
							: '无法建立宿主连接，请刷新并核对本地任务目录。',
			});
		}
	});
	app.get(url + '/events', async (req, reply) => {
		if (!binding || req.headers['x-vibe-binding'] !== binding || Object.keys(req.query as object).length)
			return reply.code(403).send();
		const controller = await session;
		if (!controller || end) return reply.code(409).send();
		reply.hijack();
		const res = reply.raw;
		res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
		let latest: HostView | undefined;
		let flush: NodeJS.Timeout | undefined;
		const detach = controller.attach((view) => {
			latest = view;
			flush ??= setTimeout(() => {
				flush = undefined;
				if (res.writableLength > 512 * 1024) res.end();
				else res.write('data: ' + JSON.stringify(latest) + '\n\n');
			}, 80);
		});
		const ping = setInterval(() => res.write(': ping\n\n'), 15000);
		end = () => res.end();
		res.once('close', () => {
			clearInterval(ping);
			clearTimeout(flush);
			detach?.();
			end = undefined;
		});
	});
	app.post(url + '/input', { bodyLimit: 16384 }, async (req, reply) => {
		if (
			!binding ||
			req.headers.origin !== 'http://' + host ||
			req.headers['x-vibe-csrf'] !== csrf ||
			req.headers['x-vibe-binding'] !== binding
		)
			return reply.code(403).send();
		const command = hostCommand.safeParse(req.body);
		if (!command.success || Object.keys(req.query as object).length) return reply.code(400).send();
		if (!(await (await session)?.act(command.data))) return reply.code(409).send();
		if (command.data.action.type === 'disconnect') await close();
		return reply.code(204).send();
	});
	return close;
}
