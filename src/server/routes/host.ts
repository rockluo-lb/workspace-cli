import { randomUUID } from 'node:crypto';
import { hostCommand, hostConnect, type HostView } from '../../contracts/host.js';
import { workspaceId } from '../../core/shared/state-paths.js';
import { openController } from '../host/controller.js';
import { api, type RouteContext } from './context.js';

export function registerHost({ app, root, csrf, host }: RouteContext, expires: () => number) {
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
	app.get(url, async () => ({ enabled: true, busy: !!session }));
	app.post(url + '/connect', async (req, reply) => {
		if (req.headers.origin !== 'http://' + host || req.headers['x-vibe-csrf'] !== csrf)
			return reply.code(403).send();
		const input = hostConnect.safeParse(req.body);
		if (!input.success || Object.keys(req.query as object).length) return reply.code(400).send();
		const takeover = input.data.takeover;
		if (takeover && takeover.workspace !== workspaceId(root)) return reply.code(403).send();
		if (session) return reply.code(409).send();
		const current = (session = openController(root, input.data.key, takeover?.runId));
		try {
			await current;
			if (current !== session || req.raw.aborted || reply.raw.destroyed || Date.now() >= expires()) throw Error();
			binding = randomUUID();
			timer = setTimeout(() => void close().catch(() => {}), expires() - Date.now());
			return { binding };
		} catch {
			if (current === session) await close().catch(() => {});
			return reply
				.code(409)
				.send({
					error: takeover
						? '无法接管。请确认原派发已结束、工作区干净、分支和提交匹配，且无其他控制者。'
						: '无法创建托管任务，请核对任务是否已存在、项目目录与 Codex 权限。',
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
