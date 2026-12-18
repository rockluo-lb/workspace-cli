import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Input, message, Modal, Progress, Select, Space, Spin, Table, Tag } from 'antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { statuses, type Overview, type Summary } from '../../src/contracts/dashboard';
import { client, deleteTask, overview } from './api';
import s from './style.module.css';
import { decisionTitle, eventLabel, statusLabels } from './taskLabels';

const Palace = lazy(() => import('./Palace'));
const Detail = lazy(() => import('./Detail'));

const metrics = [
	['running', '执行中', '#4762d9', 'M3 12h4l3-8 4 16 3-8h4'],
	['pending', '待人工决策', '#bd750d', 'M4 4h16v13H9l-5 4z M9 9h6 M9 12h3'],
	['blocked', '受阻', '#d45050', 'M12 3 2 20h20z M12 9v4 M12 16v.3'],
	['ready', '可交付', '#008866', 'M4 12l5 5L20 6'],
] as const;
function badgeColor(state: string) {
	if (state === 'Ready') return 'green';
	if (state === 'Blocked') return 'red';
	if (state === 'Awaiting Decision') return 'gold';
	return state === 'Aborted' ? 'default' : 'blue';
}
function taskId(t: Summary) {
	return t.workspace + '/' + t.jiraKey;
}
function destination(t: Summary, area: string, current: string) {
	const view =
		area === 'activity'
			? 'activity'
			: area === '/acceptance'
				? 'acceptance'
				: t.pendingDecision
					? 'decision'
					: t.acceptance || t.displayStatus === 'Ready'
						? 'acceptance'
						: 'plan';
	return '/tasks/' + t.jiraKey + '?view=' + view + (current === t.workspace ? '' : '&workspace=' + t.workspace);
}
function Home({ data }: { data: Overview }) {
	const { pathname } = useLocation();
	const [filter, setFilter] = useState<string>();
	const [search, setSearch] = useState('');
	const decisions = pathname === '/decisions';
	const acceptance = pathname === '/acceptance';
	const home = !decisions && !acceptance;
	const [modal, modalHolder] = Modal.useModal();
	const [notice, noticeHolder] = message.useMessage();
	function confirmDelete(task: Summary) {
		modal.confirm({
			title: '删除 ' + task.jiraKey + ' 的本地记录？',
			content: (
				<>
					<p>
						<strong>{task.title}</strong>
					</p>
					<p>
						项目 {task.project} · 工作区 {task.workspace}
					</p>
					<p>
						将永久删除本次任务的需求快照、计划、进度、日志和验收报告，无法恢复。代码、Git
						分支、记忆库及其他项目的同名任务会保留。
					</p>
				</>
			),
			okText: '删除记录',
			cancelText: '取消',
			okButtonProps: { danger: true },
			focusable: { autoFocusButton: 'cancel' },
			async onOk() {
				try {
					await deleteTask(task);
					client.removeQueries({ queryKey: [task.workspace, task.jiraKey] });
					client.removeQueries({
						queryKey: ['report'],
						predicate: ({ queryKey }) => queryKey[2] === task.jiraKey && queryKey[3] === task.runId,
					});
					void client.invalidateQueries({ queryKey: ['lookup', task.jiraKey] });
					void notice.success('已删除 ' + task.project + ' · ' + task.jiraKey + ' 的本地记录');
				} catch (error) {
					void notice.error(error instanceof Error ? error.message : '删除未完成，请刷新列表。');
				} finally {
					await client.invalidateQueries({ queryKey: ['overview'] });
				}
			},
		});
	}
	const projects = new Map<string, Set<string>>();
	for (const task of data.tasks) {
		const ids = projects.get(task.project) ?? new Set<string>();
		ids.add(task.workspace);
		projects.set(task.project, ids);
	}
	function projectName(t: Summary) {
		return projects.get(t.project)!.size > 1 ? t.project + ' · ' + t.workspace.slice(0, 6) : t.project;
	}
	const tasks = data.tasks.filter(
		(t) =>
			(!decisions || t.pendingDecision) &&
			(!filter ||
				t.displayStatus === filter ||
				(filter === 'running' &&
					['Planning', 'Developing', 'Reviewing', 'Verifying'].includes(t.displayStatus))) &&
			(t.jiraKey + ' ' + t.title + ' ' + (t.originalTitle ?? '') + ' ' + t.project)
				.toLowerCase()
				.includes(search.trim().toLowerCase())
	);
	return (
		<>
			{modalHolder}
			{noticeHolder}
			<h1>{home ? '工作台概览' : decisions ? '人工决策' : '验收与交付'}</h1>
			{home && (
				<div className={s.metrics}>
					{metrics.map(([key, title, color, icon], i) => {
						const state = ['running', 'Awaiting Decision', 'Blocked', 'Ready'][i];
						return (
							<button
								key={key}
								aria-pressed={filter === state}
								onClick={() => setFilter(filter === state ? undefined : state)}
							>
								<span>{title}</span>
								<strong>{data.counts[key]}</strong>
								<svg
									width="36"
									height="36"
									viewBox="0 0 24 24"
									style={{ color, backgroundColor: color + '12' }}
								>
									<path
										d={icon}
										stroke="currentColor"
										strokeWidth="1.8"
										fill="none"
										strokeLinecap="round"
										strokeLinejoin="round"
									/>
								</svg>
							</button>
						);
					})}
				</div>
			)}
			<section>
				<div className={s.tools}>
					<h2>
						{home ? '全部任务' : decisions ? '待确认事项' : '验收进度'} <small>{tasks.length}</small>
					</h2>
					<Input
						allowClear
						aria-label="搜索任务"
						placeholder="搜索工单号、标题或项目"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						style={{ width: 220 }}
					/>
					{!decisions && (
						<Select
							aria-label="任务状态"
							allowClear
							placeholder="全部状态"
							style={{ width: 170 }}
							value={filter}
							onChange={setFilter}
							options={[
								{ value: 'running', label: '执行中' },
								...statuses.map((value) => ({ value, label: statusLabels[value] })),
							]}
						/>
					)}
				</div>

				<Table<Summary>
					rowKey={taskId}
					pagination={tasks.length > 12 ? { pageSize: 12, showSizeChanger: false } : false}
					scroll={{ x: 800 }}
					dataSource={tasks}
					locale={{
						emptyText: (
							<Empty
								image={Empty.PRESENTED_IMAGE_SIMPLE}
								description={
									search || filter ? '没有匹配的任务' : decisions ? '暂无待决策事项' : '本机暂无任务'
								}
							/>
						),
					}}
					columns={[
						{
							title: '任务',
							width: '34%',
							render: (_, t) => (
								<Link className={s.title} to={destination(t, pathname, data.workspace)}>
									<b>{t.jiraKey}</b>
									<small title={t.workspace}>{projectName(t)}</small>
									{t.title}
								</Link>
							),
						},
						{
							title: '状态',
							render: (_, t) => (
								<Tag color={badgeColor(t.displayStatus)}>{statusLabels[t.displayStatus]}</Tag>
							),
						},
						...(decisions
							? [
									{
										title: '待办事项',
										render: (_: unknown, t: Summary) =>
											t.pendingDecision && decisionTitle(t.pendingDecision),
									},
								]
							: [
									{
										title: '已提交步骤',
										width: 150,
										render: (_: unknown, t: Summary) => (
											<div className={s.progress}>
												<Progress
													percent={
														t.steps.total ? (100 * t.steps.committed) / t.steps.total : 0
													}
													showInfo={false}
													size="small"
												/>
												{t.steps.committed}/{t.steps.total}
											</div>
										),
									},
									{
										title: '逐项验收',
										render: (_: unknown, t: Summary) =>
											t.acceptance
												? t.acceptance.passed + ' / ' + t.acceptance.total + ' 通过'
												: '未启用',
									},
								]),
						{
							title: '操作',
							render: (_, t) => (
								<Space size={8} style={{ whiteSpace: 'nowrap' }}>
									<Link to={destination(t, pathname, data.workspace)}>
										{acceptance
											? '查看验收'
											: t.pendingDecision
												? '查看决策'
												: t.blocker
													? '查看阻塞'
													: '查看详情'}{' '}
										→
									</Link>
									{home && (
										<Button
											size="small"
											type="text"
											danger
											disabled={!t.canDelete}
											title={!t.canDelete ? '有执行中的 Agent，暂不可删除' : '删除本地任务记录'}
											aria-label={'删除 ' + projectName(t) + ' ' + t.jiraKey + ' 的本地记录'}
											onClick={() => confirmDelete(t)}
										>
											删除
										</Button>
									)}
								</Space>
							),
						},
					]}
				/>
			</section>
			{home && (
				<section>
					<h2>最近活动</h2>
					{data.tasks
						.filter((t) => t.latest)
						.slice(0, 6)
						.map((t) => (
							<Link
								key={taskId(t)}
								to={destination(t, 'activity', data.workspace)}
								className={s.activity}
							>
								<b>{t.jiraKey}</b>
								<small title={t.workspace}>{projectName(t)}</small>
								<span>{t.latest && eventLabel(t.latest.label)}</span>
								<time>{new Date(t.latest!.at).toLocaleString()}</time>
							</Link>
						))}
					{!data.tasks.some((t) => t.latest) && <p>暂无活动记录</p>}
				</section>
			)}
		</>
	);
}
export function App() {
	const [connected, setConnected] = useState(false);
	const location = useLocation();
	const memoryPage = location.pathname === '/memory';
	const q = useQuery({ queryKey: ['overview', window.location.origin], queryFn: overview, enabled: !memoryPage });
	const workspace = memoryPage ? undefined : q.data?.workspace;
	useEffect(() => {
		if (!workspace) return;
		const source = new EventSource('/api/v1/events');
		source.onopen = () => {
			setConnected(true);
			void client.invalidateQueries();
		};
		source.onerror = () => setConnected(false);
		const update = (e: MessageEvent) => {
			const { jiraKey } = JSON.parse(e.data);
			void client.invalidateQueries({ queryKey: ['overview'] });
			void client.invalidateQueries({ queryKey: [workspace, jiraKey] });
		};
		source.addEventListener('task.updated', update);
		return () => {
			source.removeEventListener('task.updated', update);
			source.close();
		};
	}, [workspace]);
	const data = q.data;
	return (
		<>
			<header>
				<div className={s.bar}>
					<Link className={s.brand} to="/">
						<svg width="32" height="32" viewBox="0 0 32 32">
							<rect width="32" height="32" fill="#4662de" rx="9" />
							<path
								d="M7 10l7 13 6-13m4 0-6 13"
								fill="none"
								stroke="white"
								strokeWidth="2.6"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
						Vibe
					</Link>
					<nav>
						{[
							['/', '概览'],
							['/decisions', '人工决策'],
							['/acceptance', '验收与交付'],
							['/memory', '记忆宫殿'],
						].map(([url, title]) => (
							<NavLink key={url} to={url}>
								{title}
							</NavLink>
						))}
					</nav>
					{memoryPage ? (
						<div className={s.live}>仅本机 · 自建可编辑，导入只读</div>
					) : (
						<div className={s.live}>
							<i style={{ background: connected ? '#16ab81' : '#e59328' }} />
							{connected ? '已连接' : '连接中断 · 正在重连'}
						</div>
					)}
				</div>
			</header>
			<main>
				{memoryPage ? (
					<Suspense fallback={<Spin />}>
						<Palace />
					</Suspense>
				) : (
					<>
						<div className={s.meta}>
							<span>
								全部本地项目 · {data?.name} /{' '}
								{[data?.approvalsEnabled && '决策确认', data?.feedbackEnabled && '验收反馈']
									.filter(Boolean)
									.join(' · ') || '本地任务管理'}
							</span>
							<span>
								{q.dataUpdatedAt
									? '最后同步 ' + new Date(q.dataUpdatedAt).toLocaleTimeString()
									: '正在同步'}{' '}
								<Button
									size="small"
									type="text"
									loading={q.isFetching}
									onClick={() => void client.invalidateQueries()}
								>
									刷新
								</Button>
							</span>
						</div>
						{q.isError && <Alert type="error" title={q.error.message} />}
						{q.isPending && <Spin />}
						{data && !q.isError && (
							<>
								{data.unreadable.length > 0 && (
									<Alert
										type="warning"
										title={'任务暂不可读或正在同步 · ' + data.unreadable.join('、')}
									/>
								)}
								<Routes>
									<Route
										path="/tasks/:key"
										element={
											<Suspense fallback={<Spin />}>
												<Detail data={data} />
											</Suspense>
										}
									/>
									<Route path="*" element={<Home key={location.pathname} data={data} />} />
								</Routes>
							</>
						)}
					</>
				)}
			</main>
		</>
	);
}
