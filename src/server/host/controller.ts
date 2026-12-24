import { randomUUID } from 'node:crypto';
import { redact } from '../../application/queries/files.js';
import type { HostCommand, HostView } from '../../contracts/host.js';
import { activityLog } from './activity.js';
import { hostRequest, response } from './request.js';
import { connectLead } from './session.js';

export async function openController(root: string, key: string, runId?: string) {
	const view: HostView = { key, writer: '', version: 0, phase: 'idle', activity: [], messages: [] };
	let publish: (() => void) | undefined;
	let approval: Awaited<ReturnType<Awaited<ReturnType<typeof connectLead>>['approval']>> | undefined;
	let confirmReceipt: (() => Promise<boolean | undefined>) | undefined;
	function update(phase: HostView['phase']) {
		view.phase = phase;
		view.version++;
		publish?.();
	}
	function add(role: HostView['messages'][number]['role'], text: string) {
		view.messages.push({ role, text: redact(text).slice(-6000) });
		if (view.messages.length > 16) view.messages.shift();
	}
	let pending: { id: string | number; reply: (result: object) => void; ids: string[] } | undefined;
	function clearRequest() {
		pending = undefined;
		view.request = undefined;
	}
	const activity = activityLog();
	function stopActivity() {
		view.activity = view.activity.map((item) =>
			item.status === '运行中' ? { ...item, status: '已停止', at: Date.now() } : item
		);
	}
	function closed() {
		stopActivity();
		clearRequest();
		view.approval = undefined;
		view.turnId = undefined;
		update('closed');
	}
	async function finish(status: string) {
		stopActivity();
		clearRequest();
		view.turnId = undefined;
		update('stopping');
		if (status !== 'completed')
			add('notice', status === 'interrupted' ? '已停止本轮。' : '执行异常，请核对任务状态。');
		try {
			if (confirmReceipt) {
				const recorded = await confirmReceipt();
				confirmReceipt = undefined;
				add('notice', recorded ? '已核实本次审批回执。' : '未找到本次审批回执，授权已撤销。请核对任务状态。');
			}
			view.runId = await lead.check();
			approval = view.runId ? await lead.approval().catch(() => undefined) : undefined;
			view.approval = approval && {
				...approval.question,
				summary: redact(approval.question.summary),
				reasons: approval.question.reasons.map(redact),
			};
			if (view.phase !== 'closed') update('idle');
		} catch {
			add('notice', '无法核实当前任务绑定，已断开。');
			await lead.close();
		}
	}
	let threadId = '';
	const lead = await connectLead(
		root,
		key,
		({ method, params, rpc }) => {
			if (rpc) {
				if (
					pending ||
					!threadId ||
					params.threadId !== threadId ||
					view.phase !== 'running' ||
					params.turnId !== view.turnId
				)
					return false;
				const request = hostRequest(method, params, root, lead.redactToken);
				if (!request) return false;
				if (request.type === 'question') {
					const { ids, ...publicRequest } = request;
					view.request = publicRequest;
					pending = { ...rpc, ids };
				} else {
					view.request = request;
					pending = { ...rpc, ids: [] };
				}
				update('running');
				return true;
			}

			if (method === 'permissionDenied') {
				add('notice', '已拒绝未支持的工具或权限请求。');
				publish?.();
				return;
			}
			if (!threadId || params.threadId !== threadId) return;
			if (method === 'serverRequest/resolved' && pending && params.requestId === pending.id) {
				clearRequest();
				update(view.phase);
			}
			if (
				(method === 'item/started' || method === 'item/completed') &&
				view.turnId &&
				params.turnId === view.turnId &&
				view.phase === 'running'
			) {
				const records = activity.record(params.item, method === 'item/completed');
				if (records) {
					view.activity = records;
					publish?.();
				}
				return;
			}
			if (method === 'turn/started' && view.phase === 'starting') {
				view.turnId = (params.turn as { id: string }).id;
				update('running');
			}
			if (
				method === 'item/agentMessage/delta' &&
				params.turnId === view.turnId &&
				typeof params.delta === 'string'
			) {
				const last = view.messages.at(-1);
				if (last?.role === 'lead') last.text = (last.text + params.delta).slice(-6000);
				else add('lead', params.delta);
				publish?.();
			}
			if (method === 'turn/completed') {
				const turn = params.turn as { id: string; status: string };
				if (turn.id === view.turnId) void finish(turn.status);
			}
		},
		closed,
		runId
	);
	threadId = lead.threadId;
	if (runId) {
		view.runId = runId;
		add('notice', '已连接新的 Codex Lead。原任务记录已保留，未载入原会话。发送消息后开始执行。');
		await finish('completed');
		if (view.phase === 'closed') throw Error('无法核实接管状态。');
	}
	return {
		close: lead.close,
		attach(send: (snapshot: HostView) => void) {
			if (publish) return;
			view.writer = randomUUID();
			publish = () =>
				send({
					...view,
					messages: view.messages.map((m) => ({ ...m, text: lead.redactToken(redact(m.text)) })),
				});
			publish();
			return () => {
				view.writer = '';
				publish = undefined;
			};
		},
		async act({ writer, version, action }: HostCommand) {
			if (!publish || writer !== view.writer || version !== view.version) return false;
			if (action.type === 'answer' || action.type === 'permission') {
				if (
					view.phase !== 'running' ||
					!pending ||
					!view.request ||
					view.request.requestId !== action.requestId
				)
					return false;
				const result = response(view.request, action, pending.ids);
				if (!result) return false;
				pending.reply(result);
				clearRequest();
				add(
					'notice',
					action.type === 'answer'
						? '已回复宿主提问。'
						: action.allow
							? '已允许本次命令。'
							: '已拒绝本次命令。'
				);
				update('running');
				return true;
			}
			if (action.type === 'interrupt') {
				if (view.phase !== 'running' || action.turnId !== view.turnId) return false;
				clearRequest();
				update('stopping');
				try {
					await lead.interrupt(action.turnId);
				} catch {
					await lead.close();
				}
				return true;
			}
			if (view.phase !== 'idle' && !(view.phase === 'closed' && action.type === 'disconnect')) return false;
			if (action.type === 'disconnect') {
				closed();
				await lead.close();
				return true;
			}
			if (
				action.type === 'approve' &&
				(!approval ||
					action.requestId !== approval.question.requestId ||
					action.reply !== approval.question.reply)
			)
				return false;
			update('starting');
			view.approval = undefined;
			try {
				let text: string;
				if (action.type === 'approve' && approval) {
					try {
						confirmReceipt = await approval.confirm(action.requestId, action.reply);
					} catch {
						await finish('completed');
						return false;
					}
					text =
						'The human explicitly approved this decision. Run vibe decision ' +
						key +
						' --approve ' +
						approval.question.approvalId +
						' --reply "' +
						action.reply +
						'" then continue the workflow.';
					add('user', action.reply);
					add('notice', '等待 Lead 通过 CLI 记录审批。');
				} else if (action.type === 'message') {
					text = action.text;
					add('user', text);
				} else throw Error();
				approval = undefined;
				activity.reset();
				view.activity = [];
				const turn = await lead.start(text);
				if (!view.turnId && (view.phase as string) === 'starting') {
					view.turnId = turn;
					update('running');
				}
				return true;
			} catch {
				add('notice', '请求未确认，请核对任务后再操作。');
				await lead.close();
				return false;
			}
		},
	};
}
