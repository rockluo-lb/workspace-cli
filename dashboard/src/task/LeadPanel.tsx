import { Alert, Button, Input, Popconfirm, Spin, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Summary } from '../../../src/contracts/dashboard';
import type { HostCommand, HostView } from '../../../src/contracts/host';
import { client, request } from '../api/client';
import { connect, enableHost, send, stream } from '../api/host';
import s from './LeadPanel.module.css';
import LeadRequest from './LeadRequest';
import { LeadRun } from './LeadRun';

const phases = { idle: '等待输入', starting: '发送中', running: '执行中', stopping: '正在同步', closed: '连接已关闭' };
const storage = 'vibe-lead';
export default function LeadPanel({
	detailKey,
	workspace,
	local,
	tasks,
}: {
	tasks?: Summary[];
	detailKey?: string;
	workspace: string;
	local: boolean;
}) {
	const [canEnable, setCanEnable] = useState(false);
	const [enabled, setEnabled] = useState<boolean>();
	const [binding, setBinding] = useState(() => sessionStorage.getItem(storage) ?? '');
	const [view, setView] = useState<HostView>();
	const task = tasks?.find((t) => t.workspace === workspace && t.jiraKey === (detailKey ?? view?.key));
	const lastText = view?.messages.at(-1)?.text;
	const [online, setOnline] = useState(false);
	const [failure, setFailure] = useState<{ text: string; run?: string | null }>();
	const error = failure && (!failure.run || failure.run === task?.runId) ? failure.text : undefined;
	const [busy, setBusy] = useState(false);
	const [key, setKey] = useState('');
	const [text, setText] = useState('');
	const [open, setOpen] = useState(!!binding);
	const logRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		void request('/host')
			.then((r) => r.json())
			.then((r) => {
				setCanEnable(r.canEnable === true);
				setEnabled(r.enabled);
			})
			.catch(() => setFailure({ text: '无法读取托管配置，请刷新重试。' }));
	}, []);
	useEffect(() => {
		if (!enabled || !binding) return;
		const controller = new AbortController();
		const signal = controller.signal;
		let timer: number;
		async function listen() {
			const result = await stream(binding, signal, (next) => {
				if (signal.aborted) return;
				if (next.phase === 'closed') void client.invalidateQueries();
				setView(next);
				setOnline(true);
			}).catch(() => undefined);
			if (signal.aborted) return;
			setOnline(false);
			if (result === 'expired') {
				sessionStorage.removeItem(storage);
				setBinding('');
				void client.invalidateQueries();
				setView(undefined);
				setFailure({ text: '连接已失效，请核对任务状态。' });
				return;
			}
			timer = window.setTimeout(listen, result === 'busy' ? 3000 : 1200);
		}
		void listen();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [binding, enabled]);
	useEffect(() => {
		if (open && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
	}, [open, view?.messages.length, lastText]);
	if (local && canEnable && enabled === false)
		return (
			<section className={s.panel}>
				<div className={s.head}>
					<strong>宿主会话</strong>
					<span>托管未开启</span>
					<Popconfirm
						title="允许本次工作台托管 Codex？"
						description="仅限当前项目。连接并发送消息后，Codex 可执行命令、修改文件并使用模型额度。关闭服务后失效。"
						okText="确认开启"
						cancelText="取消"
						onConfirm={async () => {
							setBusy(true);
							try {
								await enableHost();
								setEnabled(true);
								setFailure(undefined);
								setOpen(true);
							} catch (err) {
								setFailure({ text: (err as Error).message });
							} finally {
								setBusy(false);
							}
						}}
					>
						<Button size="small" type="primary" loading={busy}>
							开启托管
						</Button>
					</Popconfirm>
				</div>
				{error && <Alert type="warning" title={error} />}
			</section>
		);
	if (detailKey && (!enabled || !local || detailKey !== view?.key)) {
		const unavailable = !task?.runId
			? '未找到本项目的有效运行'
			: task.hosted
				? '其他会话正在托管'
				: task.role
					? '仍有运行中的派发，请先在原宿主完成交接'
					: task.status === 'aborted'
						? '任务已终止'
						: undefined;
		const reason = !local
			? '跨工作区 · 仅查看'
			: enabled === undefined
				? '正在读取连接状态'
				: !enabled
					? '托管未开启'
					: binding
						? '已有连接'
						: (unavailable ?? (busy ? '正在连接' : error ? '连接失败' : '未连接'));
		return (
			<section className={s.panel}>
				<div className={s.head}>
					<Button type="text" aria-expanded={open} onClick={() => setOpen(!open)}>
						<strong>{open ? '▾' : '▸'} 宿主会话</strong>
					</Button>
					<Tag>{reason}</Tag>
				</div>
				{open && (
					<div className={s.content}>
						{error && <Alert type="warning" title={error} />}
						{!local || !enabled ? (
							<span>
								请在任务所属项目根目录运行 <code>vibe dashboard</code>
								，在新工作台开启托管。跨项目仅可查看任务数据。
							</span>
						) : binding ? (
							<span>
								请返回<Link to="/">工作台</Link>核对当前托管会话。
							</span>
						) : unavailable ? (
							<span>{unavailable}</span>
						) : (
							<>
								<span>
									新 Codex Lead
									将读取本地任务记录，不会同步原对话。发送消息会使用模型额度，可执行命令和修改项目文件。
								</span>
								<div className={s.row}>
									<Popconfirm
										key={task?.runId}
										title={'确认接管 ' + detailKey + '？'}
										description="请先停止原宿主和子任务，避免同时修改工作区。连接后由你发送第一条消息。"
										okText="已停止，确认接管"
										cancelText="取消"
										onConfirm={() => act()}
									>
										<Button type="primary" loading={busy}>
											连接新的 Codex Lead
										</Button>
									</Popconfirm>
								</div>
							</>
						)}
					</div>
				)}
			</section>
		);
	}
	if (!enabled || !local) return null;
	async function act(action?: HostCommand['action']) {
		setBusy(true);
		setFailure(undefined);
		try {
			if (!action) {
				if (detailKey && (!local || !task?.runId || task.jiraKey !== detailKey)) return;
				const id =
					detailKey && task?.runId
						? await connect(detailKey, { workspace, runId: task.runId, stopped: true })
						: await connect(key.trim().toUpperCase());
				sessionStorage.setItem(storage, id);
				setBinding(id);
				void client.invalidateQueries();
				setOpen(true);
			} else if (view && online) {
				await send(binding, view, action);
				if (action.type === 'message') setText('');
				if (action.type === 'disconnect') {
					sessionStorage.removeItem(storage);
					setBinding('');
					void client.invalidateQueries();
					setView(undefined);
					setKey('');
					setText('');
					setOnline(false);
				}
			}
		} catch (err) {
			setFailure({ text: (err as Error).message, run: task?.runId });
		} finally {
			setBusy(false);
		}
	}
	const idle = !!view && online && view.phase === 'idle' && !busy;
	const approval = view?.approval;
	return (
		<section className={s.panel}>
			<div className={s.head}>
				<Button type="text" onClick={() => setOpen(!open)} aria-expanded={open}>
					<strong>
						{open ? '▾' : '▸'} {binding ? 'Lead 会话' : '新建托管任务'}
					</strong>
				</Button>
				{binding && (
					<>
						{view && <Tag color="blue">{view.key}</Tag>}
						{!online || view?.phase === 'running' ? <Spin size="small" /> : null}
						<span>{online && view ? phases[view.phase] : '正在重连，其他页面可能正在控制'}</span>
						{view?.runId && !detailKey && (
							<Link to={'/tasks/' + view.key + '?workspace=' + workspace}>查看任务 →</Link>
						)}
					</>
				)}
			</div>
			{open && (
				<div className={s.content}>
					{error && <Alert type="warning" title={error} />}
					{!binding ? (
						<form
							onSubmit={(e) => {
								e.preventDefault();
								void act();
							}}
						>
							<span>
								仅限本项目的新工单。发送消息后，Codex 可在当前项目执行命令、修改文件并使用模型额度。
							</span>
							<div className={s.row}>
								<Input
									placeholder="输入新工单号，如 PJ-123"
									value={key}
									onChange={(e) => setKey(e.target.value)}
									maxLength={64}
								/>
								<Button type="primary" htmlType="submit" loading={busy} disabled={!key.trim()}>
									连接 Lead
								</Button>
							</div>
						</form>
					) : (
						view && (
							<>
								<LeadRun view={view} task={task} online={online} />
								<div className={s.log} ref={logRef} aria-label="最近的对话">
									{view.messages.length
										? view.messages.map((m, i) => (
												<div key={view.messages.length - i} className={s[m.role]}>
													<b>{{ lead: 'Lead', user: '我', notice: '提示' }[m.role]}</b>
													{m.text}
												</div>
											))
										: '已连接临时会话。请发送工单需求与基线分支，Lead 将使用 Vibe 初始化任务。'}
								</div>
								{view.request && (
									<LeadRequest
										key={view.request.requestId}
										request={view.request}
										act={act}
										disabled={!online || busy}
									/>
								)}
								{approval && (
									<div className={s.approval}>
										<strong>{approval.question}</strong>
										<div>{approval.summary}</div>
										<div>{approval.reasons.join(' · ')}</div>
										<Popconfirm
											title={approval.question}
											description="只授权本次展示的范围，最终以 CLI 回执为准。"
											okText="确认"
											cancelText="取消"
											onConfirm={() =>
												act({
													type: 'approve',
													requestId: approval.requestId,
													reply: approval.reply,
												})
											}
										>
											<Button disabled={!idle}>{approval.reply}</Button>
										</Popconfirm>{' '}
										如需调整，请直接回复。
									</div>
								)}
								<Input.TextArea
									autoSize={{ minRows: 2, maxRows: 6 }}
									maxLength={3000}
									placeholder="输入消息，普通回复不会批准业务决策"
									value={text}
									onChange={(e) => setText(e.target.value)}
								/>
								<div className={s.row}>
									<Button
										disabled={!online || busy || (!idle && view.phase !== 'closed')}
										onClick={() => act({ type: 'disconnect' })}
									>
										结束托管
									</Button>
									<span className={s.hint}>收起面板不会停止执行</span>
									{view.phase === 'running' && view.turnId ? (
										<Button
											danger
											disabled={!online || busy}
											onClick={() => act({ type: 'interrupt', turnId: view.turnId! })}
										>
											停止本轮
										</Button>
									) : (
										<Button
											type="primary"
											loading={busy}
											disabled={!idle || !text.trim()}
											onClick={() => act({ type: 'message', text })}
										>
											发送
										</Button>
									)}
								</div>
							</>
						)
					)}
				</div>
			)}
		</section>
	);
}
