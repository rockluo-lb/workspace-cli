import { useQuery } from '@tanstack/react-query';
import { Alert, Drawer, message, Spin, Tabs, Tag } from 'antd';
import { Fragment, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import type { Overview } from '../../../src/contracts/dashboard';
import { agentState } from '../../../src/contracts/task-activity';
import { detail } from '../api/tasks';
import { Disclosure } from '../shared/Disclosure';
import { decisionTitle, eventLabel, label, statusLabels } from '../shared/taskLabels';
import { Acceptance } from './acceptance/Acceptance';
import { DispatchLog, HostTools, TaskTimeline } from './Activity';
import { AgentPanel } from './AgentPanel';
import { Decision } from './Decision';
import s from './Detail.module.css';
import { DetailIcon } from './DetailIcon';
import { Plan } from './Plan';
import { Reviews } from './reviews/Reviews';
import { Lines } from './TaskText';
import { TodoList } from './TodoList';
import { WorkflowPanel } from './workflow/WorkflowPanel';
import { WorkspaceMatches } from './WorkspaceMatches';
export default function Detail({ data }: { data: Overview }) {
	const { key = '' } = useParams();
	const [notice, holder] = message.useMessage();
	const [params, setParams] = useSearchParams();
	const workspace = params.get('workspace');
	const [panel, setPanel] = useState<{ run: string; type: 'tools' | 'logs' }>();
	const [todoRun, setTodoRun] = useState<{ run: string; token?: string }>();
	const workspaceId = workspace || data.workspace;
	const current = (t: Overview['tasks'][number]) => t.jiraKey === key && t.workspace === workspaceId;
	const summary = data.tasks.find(current) ?? data.playgrounds.find(current);
	const q = useQuery({
		queryKey: [workspaceId, key, summary?.runId, summary?.revision],
		queryFn: () => detail(key, workspace),
		// Keep the drawer mounted across revisions, never across workspaces, tasks or runs.
		placeholderData: (previous, query) =>
			summary &&
			query?.queryKey[0] === workspaceId &&
			previous?.jiraKey === key &&
			previous.runId === summary.runId
				? previous
				: undefined,
	});
	const task = q.data;
	const active = task?.attempts.find((a) => a.active);
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		const timer = setInterval(() => setNow(Date.now()), 30000);
		return () => clearInterval(timer);
	}, [active]);
	const observedAt = Math.max(now, q.dataUpdatedAt);
	if (!task || q.isError)
		return (
			<>
				{!workspace && q.isError && <WorkspaceMatches taskKey={key} current={data.workspace} />}
				{q.isPending ? <Spin /> : <Alert type="warning" title={q.error?.message ?? '正在同步'} />}
			</>
		);
	function changeView(view: string) {
		const next = new URLSearchParams(params);
		next.set('view', view);
		setParams(next, { preventScrollReset: true });
	}
	const runKey = `${workspaceId}/${key}/${task.runId}`;
	const d = task.pendingDecision;
	const view =
		params.get('view') ??
		(d ? 'decision' : ['Ready', 'Verifying'].includes(task.displayStatus) ? 'acceptance' : 'plan');
	const toolCount = task.hostUsage.reduce((total, item) => total + item.count, 0);
	const tools = panel?.type === 'tools';
	function notify(text: string, ok: boolean) {
		void notice.open({ type: ok ? 'success' : 'error', content: text });
	}
	return (
		<Fragment key={runKey}>
			{holder}
			<div className={s.heading}>
				<div>
					<div className={s.title}>
						<h1>{task.title || key}</h1>
						<Tag
							color={
								task.displayStatus === 'Blocked'
									? 'red'
									: d
										? 'gold'
										: task.displayStatus === 'Ready'
											? 'green'
											: 'blue'
							}
						>
							{statusLabels[task.displayStatus]}
						</Tag>
					</div>
					<div className={s.meta}>
						{summary && (
							<span>
								<DetailIcon name="folder" />
								{summary.project}
							</span>
						)}
						<span>
							<DetailIcon name="branch" />
							{task.branch}
						</span>
						{task.playground ? (
							<Tag color="purple">Mock 演练 · 只读</Tag>
						) : (
							workspaceId !== data.workspace && <span>跨工作区</span>
						)}
						{d && view !== 'decision' && (
							<button onClick={() => changeView('decision')}>{decisionTitle(d)} →</button>
						)}
					</div>
				</div>
				<div className={s.actions}>
					<button onClick={() => setPanel({ run: runKey, type: 'logs' })}>
						<DetailIcon name="pulse" />
						运行记录
					</button>
					{!!task.todos.length && (
						<button
							className={s.primary}
							onClick={() => setTodoRun({ run: runKey })}
							aria-haspopup="dialog"
						>
							<DetailIcon name="todo" />
							{task.pendingTodos ? (
								<>
									待确认 <b>{task.pendingTodos}</b>
								</>
							) : (
								'已完成待办'
							)}
						</button>
					)}
				</div>
			</div>
			<WorkflowPanel
				workerState={active ? agentState(active, observedAt) : undefined}
				onTodos={(token) => setTodoRun({ run: runKey, token })}
				onNavigate={(view) => {
					changeView(view);
					requestAnimationFrame(() => {
						const target = document.getElementById('workflow-details');
						target?.focus({ preventScroll: true });
						target?.scrollIntoView({ block: 'start' });
					});
				}}
				task={task}
				syncing={q.isPlaceholderData}
			/>
			<AgentPanel task={task} now={observedAt} />
			<TodoList
				syncing={q.isPlaceholderData}
				open={todoRun?.run === runKey}
				selectedToken={todoRun?.run === runKey ? todoRun.token : undefined}
				onOpenChange={(open) => setTodoRun(open ? { run: runKey } : undefined)}
				task={task}
				workspace={workspaceId}
				notify={notify}
			/>
			<Drawer
				open={panel?.run === runKey}
				title={tools ? '宿主工具调用 · ' + toolCount + ' 次' : '运行记录'}
				onClose={() => setPanel({ run: '', type: tools ? 'tools' : 'logs' })}
				size="min(540px,100vw)"
			>
				{tools ? (
					<HostTools items={task.hostUsage} hosts={task.hosts} />
				) : (
					<div className={s.logs}>
						<p>
							状态 {label(task.status)}
							{task.profile && ' · ' + label(task.profile)} · 分支 {task.branch}
						</p>
						<p aria-live="polite">
							{task.latest && (
								<>
									最近动态 · {eventLabel(task.latest.label)} ·{' '}
									{new Date(task.latest.at).toLocaleString()}
								</>
							)}
						</p>
						{d && (
							<p>
								{decisionTitle(d)} · {d.instruction}
							</p>
						)}
						<Disclosure title="查看运行标识与宿主指引">
							<p>
								运行 ID {task.runId ?? '不可用'} · 工作区 {workspace || data.workspace}
							</p>
							<code>{task.nextAction}</code>
						</Disclosure>
						<DispatchLog task={task} />
						<TaskTimeline task={task} />
					</div>
				)}
			</Drawer>
			{task.blocker && (
				<Alert
					type="error"
					title="任务受阻"
					description={<Disclosure title="查看阻塞原因">{task.blocker}</Disclosure>}
				/>
			)}
			{!!task.warnings.length && (
				<Alert
					type="warning"
					title={
						<Disclosure title={`查看 ${task.warnings.length} 条提醒`}>
							<Lines title="提醒" items={task.warnings} />
						</Disclosure>
					}
				/>
			)}
			<div id="workflow-details" className={s.views} tabIndex={-1}>
				<Tabs
					activeKey={view}
					tabBarExtraContent={
						<button className={s.tools} onClick={() => setPanel({ run: runKey, type: 'tools' })}>
							<DetailIcon name="pulse" />
							工具调用 <b>{toolCount}</b>
						</button>
					}
					onChange={changeView}
					items={[
						{
							key: 'plan',
							label: '需求与计划',
							icon: <DetailIcon name="doc" />,
							children: <Plan task={task} />,
						},
						{
							key: 'activity',
							label: '开发与评审',
							icon: <DetailIcon name="branch" />,
							children: (
								<Reviews
									key={runKey}
									task={task}
									onTodo={(token) => setTodoRun({ run: runKey, token })}
								/>
							),
						},
						{
							key: 'decision',
							label: '人工决策',
							icon: <DetailIcon name="review" />,
							children: <Decision task={task} syncing={q.isPlaceholderData} notify={notify} />,
						},
						{
							key: 'acceptance',
							label: '验收与交付',
							icon: <DetailIcon name="check" />,
							children: <Acceptance key={task.runId} task={task} notify={notify} />,
						},
					]}
				/>
			</div>
		</Fragment>
	);
}
