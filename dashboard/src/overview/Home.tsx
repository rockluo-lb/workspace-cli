import { Button, Input, Select } from 'antd';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { statuses, type Overview, type Summary } from '../../../src/contracts/dashboard';
import s from '../shared/style.module.css';
import { eventLabel, statusLabels } from '../shared/taskLabels';
import { destination, taskId } from './taskLinks';
import { TaskTable } from './TaskTable';
const metrics = [
	['running', '执行中', '#4762d9', 'M3 12h4l3-8 4 16 3-8h4'],
	['pending', '待人工决策', '#bd750d', 'M4 4h16v13H9l-5 4z M9 9h6 M9 12h3'],
	['blocked', '受阻', '#d45050', 'M12 3 2 20h20z M12 9v4 M12 16v.3'],
	['ready', '可交付', '#008866', 'M4 12l5 5L20 6'],
] as const;
export default function Home({ data }: { data: Overview }) {
	const { pathname } = useLocation();
	const [filter, setFilter] = useState<string>();
	const [search, setSearch] = useState('');
	const decisions = pathname === '/decisions';
	const acceptance = pathname === '/acceptance';
	const home = !decisions && !acceptance;
	const projects = new Map<string, Set<string>>();
	for (const task of data.tasks) {
		const ids = projects.get(task.project) ?? new Set<string>();
		ids.add(task.workspace);
		projects.set(task.project, ids);
	}
	function projectName(t: Summary) {
		return projects.get(t.project)!.size > 1 ? t.project + ' · ' + t.workspace.slice(0, 6) : t.project;
	}
	const matches = (t: Summary) =>
		(!decisions || t.pendingDecision) &&
		(!filter ||
			t.displayStatus === filter ||
			(filter === 'running' && ['Planning', 'Developing', 'Reviewing', 'Verifying'].includes(t.displayStatus))) &&
		(t.jiraKey + ' ' + t.title + ' ' + t.project + ' ' + t.workspace)
			.toLowerCase()
			.includes(search.trim().toLowerCase());
	const tasks = data.tasks.filter(matches);
	const playgrounds = data.playgrounds.filter(matches);
	return (
		<>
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
						{home
							? data.playgrounds.length
								? '正式任务'
								: '全部任务'
							: decisions
								? '待确认事项'
								: '验收进度'}{' '}
						<small>{tasks.length}</small>
					</h2>
					{home && playgrounds.length > 0 && (
						<Button
							type="link"
							onClick={() => document.getElementById('playground')?.scrollIntoView({ block: 'start' })}
						>
							Mock 演练 · {playgrounds.length} ↓
						</Button>
					)}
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
				{(!home || tasks.length > 0 || !playgrounds.length) && (
					<TaskTable
						tasks={tasks}
						workspace={data.workspace}
						projectName={projectName}
						filtered={!!(search || filter)}
					/>
				)}
			</section>
			{home && playgrounds.length > 0 && (
				<section id="playground">
					<h2>
						Mock 演练 <small>{playgrounds.length}</small>
					</h2>
					<p>仅供查看，独立于正式任务统计。审批请在原宿主或演练工作台操作。</p>
					<div className={s.meta}>
						<Link to={'/memory?view=project&workspace=' + playgrounds[0]!.workspace}>Mock 项目记忆</Link>
					</div>
					<TaskTable
						tasks={playgrounds}
						workspace=""
						projectName={(t) => t.project}
						filtered={false}
						readOnly
					/>
				</section>
			)}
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
