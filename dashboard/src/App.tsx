import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Spin } from 'antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useMatch } from 'react-router';
import { client } from './api/client';
import { overview } from './api/tasks';
import s from './shared/style.module.css';
import { WorkspaceMatches } from './task/WorkspaceMatches';

const Home = lazy(() => import('./overview/Home'));
const Palace = lazy(() => import('./memory/Palace'));
const Detail = lazy(() => import('./task/Detail'));

export function App() {
	const key = useMatch('/tasks/:key')?.params.key;
	const search = useLocation().search;
	if (key && new URLSearchParams(search).get('choose') === '1')
		return (
			<main>
				<WorkspaceMatches taskKey={key} />
			</main>
		);
	return <Dashboard />;
}

function Dashboard() {
	const [connected, setConnected] = useState(false);
	const location = useLocation();
	const project = new URLSearchParams(location.search).get('workspace');
	const detailKey = useMatch('/tasks/:key')?.params.key;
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
	const sync = (
		<span>
			{q.dataUpdatedAt ? '最后同步 ' + new Date(q.dataUpdatedAt).toLocaleTimeString() : '正在同步'}{' '}
			<Button size="small" type="text" loading={q.isFetching} onClick={() => void client.invalidateQueries()}>
				刷新
			</Button>
		</span>
	);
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
							[
								detailKey
									? '/memory?' +
										new URLSearchParams({
											view: 'project',
											workspace: project || workspace || '',
											task: detailKey,
										})
									: project
										? '/memory?view=project&workspace=' + encodeURIComponent(project)
										: '/memory',
								'记忆宫殿',
							],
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
							{connected ? '数据已连接' : '连接中断 · 正在重连'}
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
						{detailKey ? (
							<div className={s.meta}>
								<span className={s.taskBack}>
									<Link to="/">← 返回概览</Link>
									<span>/</span>
									<b>{detailKey}</b>
								</span>
								{sync}
							</div>
						) : (
							<div className={s.meta}>
								<span>
									全部本地项目 · {data?.name} /{' '}
									{[data?.approvalsEnabled && '决策确认', data?.feedbackEnabled && '验收反馈']
										.filter(Boolean)
										.join(' · ') || '本地任务管理'}
								</span>
								{sync}
							</div>
						)}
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
								<Suspense fallback={<Spin />}>
									<Routes>
										<Route path="/tasks/:key" element={<Detail data={data} />} />
										<Route path="*" element={<Home key={location.pathname} data={data} />} />
									</Routes>
								</Suspense>
							</>
						)}
					</>
				)}
			</main>
		</>
	);
}
