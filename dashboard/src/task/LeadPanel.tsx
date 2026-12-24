import { Alert, Button, Input, Popconfirm, Spin, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { HostCommand, HostView } from '../../../src/contracts/host';
import { request } from '../api/client';
import { connect, send, stream } from '../api/host';
import s from './LeadPanel.module.css';
import LeadRequest from './LeadRequest';

const phases = { idle: '等待输入', starting: '发送中', running: '执行中', stopping: '正在同步', closed: '连接已关闭' };
const storage = 'vibe-lead';
export default function LeadPanel({
	detailKey,
	workspace,
	local,
}: {
	detailKey?: string;
	workspace: string;
	local: boolean;
}) {
	const [enabled, setEnabled] = useState<boolean>();
	const [binding, setBinding] = useState(() => sessionStorage.getItem(storage) ?? '');
	const [view, setView] = useState<HostView>();
	const [online, setOnline] = useState(false);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [key, setKey] = useState('');
	const [text, setText] = useState('');
	const [open, setOpen] = useState(!!binding);
	const logRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		void request('/host')
			.then((r) => r.json())
			.then((r) => setEnabled(r.enabled))
			.catch(() => setError('无法读取托管配置，请刷新重试。'));
	}, []);
	useEffect(() => {
		if (!enabled || !binding) return;
		const controller = new AbortController();
		const signal = controller.signal;
		let timer: number;
		async function listen() {
			const result = await stream(binding, signal, (next) => {
				if (signal.aborted) return;
				setView(next);
				setOnline(true);
			}).catch(() => undefined);
			if (signal.aborted) return;
			setOnline(false);
			if (result === 'expired') {
				sessionStorage.removeItem(storage);
				setBinding('');
				setView(undefined);
				setError('连接已失效，请核对任务状态。');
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
	}, [open, view]);
	if (detailKey && (!enabled || !local || detailKey !== view?.key)) {
		const reason = !local
			? '跨工作区 · 仅查看'
			: enabled === undefined
				? '正在读取连接状态'
				: !enabled
					? '托管未开启'
					: binding
						? '已有连接'
						: '未连接';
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
								请在任务所属项目根目录运行 <code>vibe dashboard --allow-host</code>
								，从新打开的工作台进入本任务。普通工作台连接仅同步任务数据。
							</span>
						) : binding ? (
							<span>
								请返回<Link to="/">工作台</Link>核对当前托管会话。
							</span>
						) : (
							<span>临时会话已结束或未由本服务托管。可在原宿主中继续处理本任务。</span>
						)}
					</div>
				)}
			</section>
		);
	}
	if (!enabled || !local) return null;
	async function act(action?: HostCommand['action']) {
		setBusy(true);
		setError('');
		try {
			if (!action) {
				const id = await connect(key.trim().toUpperCase());
				sessionStorage.setItem(storage, id);
				setBinding(id);
				setOpen(true);
			} else if (view && online) {
				await send(binding, view, action);
				if (action.type === 'message') setText('');
				if (action.type === 'disconnect') {
					sessionStorage.removeItem(storage);
					setBinding('');
					setView(undefined);
					setKey('');
					setText('');
					setOnline(false);
				}
			}
		} catch (err) {
			setError((err as Error).message);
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
