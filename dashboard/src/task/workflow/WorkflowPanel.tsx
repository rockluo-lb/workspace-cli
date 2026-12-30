import { useEffect, useRef, useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import { devLabel } from '../../../../src/contracts/dev';
import { agentState } from '../../../../src/contracts/task-activity';
import { decisionTitle, label } from '../../shared/taskLabels';
import { Repairs } from './Repairs';
import { StageAgents } from './StageAgents';
import s from './WorkflowPanel.module.css';
import { returnsFor, roles, stages, workflowProgress } from './workflowProgress';
const stageLabels = {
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
function Icon({ state }: { state: keyof typeof stageLabels }) {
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

export function WorkflowPanel({
	now,
	onTodos,
	task,
	syncing,
	onNavigate,
}: {
	task: Task;
	now: number;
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
	const workerState = active && agentState(active, now);
	const [selection, setSelection] = useState<{ dispatch?: string; stage: number | null }>();
	const dispatch = active?.id ?? task.attempts[0]?.id;
	const expanded = selection && selection.dispatch === dispatch ? selection.stage : active && roles.get(active.role);
	const labels = { ...stageLabels, running: workerState ? label(workerState) : stageLabels.running };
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
								const attempts = task.attempts.filter((a) => roles.get(a.role) === i);
								const expandable = attempts.length > 0;
								const shown = expandable && expanded === i;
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
										<button
											type="button"
											className={s.node}
											aria-expanded={expandable ? shown : undefined}
											onClick={() =>
												expandable
													? setSelection({ dispatch, stage: shown ? null : i })
													: navigate(i)
											}
										>
											<b>
												<Icon
													state={
														status === 'running' && workerState !== 'running'
															? 'waiting'
															: status
													}
												/>
												{title}
											</b>
											<small>
												{i === 3 &&
												step?.origin === 'fix' &&
												status === 'running' &&
												workerState === 'running'
													? '修复中'
													: labels[status]}
											</small>
										</button>
										{shown && (
											<StageAgents
												key={title}
												attempts={attempts}
												task={task}
												now={now}
												onNavigate={() => navigate(i)}
											/>
										)}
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

						{state === 'ready' && task.actionKind === 'branch-review' && (
							<span>上次验收通过 · 最新提交待分支评审</span>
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
