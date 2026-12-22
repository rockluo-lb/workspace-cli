import { useEffect, useRef, useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import { devLabel } from '../../../../src/contracts/dev';
import { decisionTitle, label } from '../../shared/taskLabels';
import s from './WorkflowPanel.module.css';
import { localFixStatus, repairCriteria, repairStatus, returnsFor, stages, workflowProgress } from './workflowProgress';

const labels = {
	sync: '同步中',
	stopped: '已终止',
	decision: '待人工确认',
	blocked: '受阻',
	failed: '未通过',
	ready: '可交付',
	running: '执行中',
	waiting: '待推进',
	done: '已完成',
	future: '未开始',
};
function Icon({ state }: { state: keyof typeof labels }) {
	return (
		<svg
			aria-hidden="true"
			className={state === 'running' ? s.spin : undefined}
			width="19"
			height="19"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.2"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<circle cx="12" cy="12" r="9" strokeDasharray={state === 'running' ? '39 18' : undefined} />
			{(state === 'done' || state === 'ready') && <path d="m8 12 3 3 5-6" />}
			{state === 'failed' && <path d="m9 9 6 6m0-6-6 6" />}
			{state === 'decision' && <path d="M12 7v5l3 2" />}
			{(state === 'blocked' || state === 'stopped') && <path d="M10 9v6m4-6v6" />}
		</svg>
	);
}
function Elapsed({ since }: { since: string }) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
	if (!Number.isFinite(seconds)) return null;
	return (
		<time dateTime={since}>
			已派发 {Math.floor(seconds / 60)} 分 {seconds % 60} 秒
		</time>
	);
}

function Rework({ task }: { task: Task }) {
	const [shown, setShown] = useState(false);
	const history = returnsFor(task);
	const latest = history[0];
	if (!latest) return null;
	return (
		<div className={s.loop}>
			<button
				type="button"
				aria-expanded={shown}
				onClick={() => setShown(!shown)}
				style={{ gridColumn: latest.to + 1 + ' / ' + (latest.from + 2) }}
			>
				<span>↶ 返工 · {history.length} 次</span>
			</button>
			{shown &&
				history.map((item) => (
					<div key={item.id}>
						{stages[item.from]} → {stages[item.to]}
						{item.note && ' · ' + item.note}
					</div>
				))}
		</div>
	);
}

const actions = new Map(
	Object.entries({
		ask: '等待补充信息',
		retry: '解除阻塞后重试',
		fix: '处理修复',
		repair: '轻量修复',
		revise: '修订方案',
		commit: '提交当前步骤',
		recover: '检查未完成的改动',
		review: '确认计划',
		base: '确认开发基线',
	})
);

type RepairProps = { task: Task; syncing: boolean; onTodos: (token: string) => void };
function LocalRepairs({ task, syncing, onTodos }: RepairProps) {
	const fixes = task.fixes;
	if (!fixes?.length) return null;
	const pending = fixes.find((f) => !f.sha);
	return (
		<details className={s.repairs}>
			<summary>
				轻量修复 · 已提交 {fixes.filter((f) => f.sha).length}/{fixes.length} 项
				<span>
					{syncing ? '同步中' : pending ? pending.id + ' · ' + localFixStatus(task, pending) : '局部检查通过'}
				</span>
			</summary>
			{fixes
				.slice()
				.reverse()
				.map((f) => {
					const todo = task.todos.findIndex((t) => t.token === f.todoToken);
					return (
						<div key={f.id}>
							<b>{f.id}</b>
							<details>
								<summary>{f.commitMessage.split(': ').slice(1).join(': ') || f.commitMessage}</summary>
								<div>{f.description}</div>
								<div>
									{new Date(f.createdAt).toLocaleString('zh-CN')} ·{' '}
									{f.dev ? devLabel(f.dev) : '宿主 Agent'}
								</div>
								{f.expectedFiles.map((file) => (
									<div key={file}>{file}</div>
								))}
								{f.checks?.map((c, i) => (
									<div key={i}>
										{c.code === 0 ? '通过' : '失败'} · {c.command}
									</div>
								))}
								{f.note && <div>验证记录 · {f.note}</div>}
								{f.sha && <div>提交 · {f.sha}</div>}
							</details>
							{f.reviewSource && <span>评审问题 {f.reviewSource.findingIds.join('、')}</span>}
							{f.acceptanceIds?.join('、')}
							{todo >= 0 && (
								<button type="button" onClick={() => onTodos(task.todos[todo].token)}>
									TODO #{String(todo + 1).padStart(2, '0')} ↗
								</button>
							)}
							<strong>{syncing ? '同步中' : localFixStatus(task, f)}</strong>
						</div>
					);
				})}
		</details>
	);
}
function Repairs(props: RepairProps) {
	return (
		<>
			<LocalRepairs {...props} />
			<StepRepairs {...props} />
		</>
	);
}
function StepRepairs({ task, syncing, onTodos }: RepairProps) {
	const fixes = task.plan?.steps.filter((step) => step.origin === 'fix') ?? [];
	if (!fixes.length) return null;
	const current =
		fixes.find((step) => step.id === task.currentStep && step.status !== 'committed') ??
		fixes.find((step) => step.status !== 'committed') ??
		fixes.at(-1)!;
	return (
		<details className={s.repairs}>
			<summary>
				修复记录 · 已提交 {fixes.filter((step) => step.status === 'committed').length}/{fixes.length} 步
				<span>
					第 {current.id} 步 · {syncing ? '同步中' : repairStatus(task, current)}
				</span>
			</summary>
			{fixes.map((step) => {
				const todo = task.todos.findIndex((item) => item.token === step.todoToken);
				const criteria = repairCriteria(task, step);
				return (
					<div key={step.id}>
						<b>第 {step.id} 步</b>
						<span>{step.title}</span>
						{step.reviewSource && <span>评审问题 {step.reviewSource.findingIds.join('、')}</span>}
						{criteria.length > 0 && <span>{criteria.join('、')}</span>}
						{todo >= 0 && (
							<button type="button" onClick={() => onTodos(task.todos[todo].token)}>
								TODO #{String(todo + 1).padStart(2, '0')} ↗
							</button>
						)}
						<strong>{syncing ? '同步中' : repairStatus(task, step)}</strong>
					</div>
				);
			})}
		</details>
	);
}
export function WorkflowPanel({
	onTodos,
	task,
	syncing,
	onNavigate,
}: {
	task: Task;
	syncing: boolean;
	onNavigate: (view: string) => void;
	onTodos: (token: string) => void;
}) {
	const [collapsed, setCollapsed] = useState(false);
	const [full, setFull] = useState(false);
	const modalRef = useRef<HTMLDialogElement>(null);
	function navigate(i: number) {
		modalRef.current?.close();
		onNavigate(i === index && decision ? 'decision' : i < 2 ? 'plan' : i < 5 ? 'activity' : 'acceptance');
	}

	const { index, state, active } = workflowProgress(task, syncing);
	const { committed, total } = task.steps;
	const open = task.plan?.steps.filter((step) => step.status !== 'committed') ?? [];
	const step =
		index === 3 ? (open.find((step) => step.id === (active?.step ?? task.currentStep)) ?? open[0]) : undefined;
	const blocked = state === 'failed' || state === 'blocked';
	const reason =
		blocked &&
		((index === 5 &&
			task.matrix.find((row) => ['blocked', 'failed'].includes(row.verification?.status ?? ''))?.verification
				?.reason) ||
			task.blocker);
	const decision = state === 'decision' && task.pendingDecision;
	const action = actions.get(task.actionKind ?? '');
	const reused = active?.sessionRef
		? task.attempts.filter((a) => a.sessionRef === active.sessionRef && a.devAction === 'RESUME').length
		: 0;
	const panel = (
		<section className={s.panel} aria-label="工作流进度">
			<div className={s.head}>
				<h2>工作流进度</h2>
				<span>
					{stages[index]} · {labels[state]}
				</span>
				<div className={s.controls}>
					{!full && (
						<button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
							{collapsed ? '展开' : '收起'}
						</button>
					)}
					<button
						type="button"
						onClick={() => {
							if (full) modalRef.current?.close();
							else {
								setFull(true);
								modalRef.current?.showModal();
							}
						}}
					>
						{full ? '退出全屏' : '全屏'}
					</button>
				</div>
			</div>
			{(!collapsed || full) && (
				<>
					<div className={s.canvas}>
						<ol className={s.track}>
							{stages.map((title, i) => {
								const status = i === index ? state : i < index ? 'done' : 'future';
								return (
									<li
										key={title}
										data-repair={
											(i === 3 &&
												step?.origin === 'fix' &&
												(state === 'running' || state === 'waiting')) ||
											undefined
										}
										data-state={status}
										aria-current={i === index ? 'step' : undefined}
									>
										<button type="button" className={s.node} onClick={() => navigate(i)}>
											<b>
												<Icon state={status} />
												{title}
											</b>
											<small>
												{i === 3 && step?.origin === 'fix' && status === 'running'
													? '修复中'
													: labels[status]}
											</small>
										</button>
									</li>
								);
							})}
						</ol>
						<Rework task={task} />
					</div>
					<div className={s.summary}>
						{decision && (
							<strong>
								{decisionTitle(decision)} · {decision.reasons.map(label).join('、') || '请查看人工决策'}
							</strong>
						)}
						{reason && <strong title={reason}>{reason}</strong>}
						{(blocked || state === 'waiting') && (
							<span>下一步 · {action ?? (blocked ? '检查受阻原因' : stages[index])}</span>
						)}

						{total > 0 && (
							<span>
								已提交 {committed}/{total} 步{' '}
								<progress aria-label="已提交步骤" max={total} value={committed} />
							</span>
						)}
						{step && (
							<strong title={step.title}>
								{step.origin === 'fix' && '修复 · '}第 {step.id} 步 · {step.title}
							</strong>
						)}
						{state === 'running' && active && (
							<>
								<span>
									{active.dev ? devLabel(active.dev) : label(active.role)}
									{reused > 0 && ' · 会话复用 ' + reused + ' 次'}
								</span>
								{active.dispatchedAt && <Elapsed since={active.dispatchedAt} />}
							</>
						)}
					</div>
					<Repairs
						task={task}
						syncing={syncing}
						onTodos={(token) => {
							modalRef.current?.close();
							onTodos(token);
						}}
					/>
				</>
			)}
		</section>
	);
	return (
		<>
			{!full && panel}
			<dialog aria-label="工作流进度全屏" ref={modalRef} onClose={() => setFull(false)} className={s.modal}>
				{full && panel}
			</dialog>
		</>
	);
}
