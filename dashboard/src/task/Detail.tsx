import { useQuery } from '@tanstack/react-query';
import { Alert, message, Spin, Tabs, Tag } from 'antd';
import { Fragment, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import type { Overview } from '../../../src/contracts/dashboard';
import { detail } from '../api/tasks';
import { Disclosure } from '../shared/Disclosure';
import s from '../shared/style.module.css';
import { decisionTitle, label, statusLabels } from '../shared/taskLabels';
import { Acceptance } from './acceptance/Acceptance';
import { Activity, HostTools } from './Activity';
import { Decision } from './Decision';
import { Plan } from './Plan';
import { Lines } from './TaskText';
import { TodoList } from './TodoList';
import { WorkflowPanel } from './workflow/WorkflowPanel';
import { WorkspaceMatches } from './WorkspaceMatches';
export default function Detail({ data }: { data: Overview }) {
	const { key = '' } = useParams();
	const [notice, holder] = message.useMessage();
	const [params, setParams] = useSearchParams();
	const workspace = params.get('workspace');
	const [compactTodos, setCompactTodos] = useState(false);
	const [todoRun, setTodoRun] = useState<{ run: string; token?: string }>();
	const workspaceId = workspace || data.workspace;
	const summary = data.tasks.find((t) => t.jiraKey === key && t.workspace === workspaceId);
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
	if (!task || q.isError)
		return (
			<>
				<Link to="/">← 返回概览</Link>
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
	function notify(text: string, ok: boolean) {
		void notice.open({ type: ok ? 'success' : 'error', content: text });
	}
	return (
		<Fragment key={runKey}>
			{holder}
			<Link to="/">← 返回概览</Link>
			<h1>
				{key} {task.title}
			</h1>
			<div className={s.milestones}>
				<Tag color={task.blocker ? 'red' : d ? 'gold' : task.displayStatus === 'Ready' ? 'green' : 'blue'}>
					{statusLabels[task.displayStatus]}
				</Tag>
				{summary && (
					<span>
						{summary.project}
						{workspace && ' · 跨工作区'}
					</span>
				)}
				{task.acceptance && (
					<span>
						验收通过 {task.acceptance.passed}/{task.acceptance.total} 项
					</span>
				)}
				{d && params.get('view') !== 'decision' && (
					<Link
						to={{ search: '?' + new URLSearchParams({ ...Object.fromEntries(params), view: 'decision' }) }}
					>
						{decisionTitle(d)} →
					</Link>
				)}
			</div>
			<WorkflowPanel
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
			<TodoList
				syncing={q.isPlaceholderData}
				compact={compactTodos}
				onCompactChange={setCompactTodos}
				open={todoRun?.run === runKey}
				selectedToken={todoRun?.run === runKey ? todoRun.token : undefined}
				onOpenChange={(open) => setTodoRun(open ? { run: runKey } : undefined)}
				task={task}
				workspace={workspaceId}
				notify={notify}
			/>
			<Disclosure title="运行详情">
				<p>
					状态 {label(task.status)}
					{task.profile && ' · ' + label(task.profile)} · 分支 {task.branch}
				</p>
				<p>
					运行 ID {task.runId ?? '不可用'} · 工作区 {workspace || data.workspace}
				</p>
				下一步 <code>{task.nextAction}</code>
			</Disclosure>
			<HostTools items={task.hostUsage} hosts={task.hosts} />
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
			<section id="workflow-details" tabIndex={-1}>
				<Tabs
					activeKey={params.get('view') ?? 'plan'}
					onChange={changeView}
					items={[
						{
							key: 'plan',
							label: '需求与计划',
							children: <Plan task={task} />,
						},
						{ key: 'activity', label: '派发与评审', children: <Activity task={task} /> },
						{ key: 'decision', label: '人工决策', children: <Decision task={task} notify={notify} /> },
						{
							key: 'acceptance',
							label: '验收与交付',
							children: <Acceptance key={task.runId} task={task} notify={notify} />,
						},
					]}
				/>
			</section>
		</Fragment>
	);
}
