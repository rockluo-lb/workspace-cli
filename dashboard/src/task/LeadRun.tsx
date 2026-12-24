import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Summary } from '../../../src/contracts/dashboard';
import type { HostView } from '../../../src/contracts/host';
import { detail } from '../api/tasks';
import { eventLabel, label, statusLabels } from '../shared/taskLabels';
import s from './LeadPanel.module.css';

export function LeadRun({ view, task, online }: { view: HostView; task?: Summary; online: boolean }) {
	const [expanded, setExpanded] = useState(false);
	const summary = task?.jiraKey === view.key && (!view.runId || task.runId === view.runId) ? task : undefined;
	const history = useQuery({
		queryKey: [summary?.workspace, view.key, summary?.runId, summary?.revision],
		queryFn: () => detail(view.key, summary?.workspace),
		enabled: expanded && !!summary,
		staleTime: 5000,
	});
	const latest = view.activity.find((a) => a.status === '运行中') ?? view.activity[0];
	const hint = view.request
		? '等待人工答复'
		: latest
			? latest.label + ' · ' + latest.status
			: summary?.latest
				? eventLabel(summary.latest.label)
				: '等待运行记录';
	const events = history.data?.runId === summary?.runId ? history.data?.timeline.slice(0, 5) : undefined;
	return (
		<div className={s.run}>
			<button type="button" className={s.toggle} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
				<strong>{expanded ? '▾' : '▸'} 运行详情</strong>
				{summary && (
					<span>
						{summary.role ? label(summary.role) : statusLabels[summary.displayStatus]}
						{summary.steps.total > 0 &&
							' · 已提交 ' + summary.steps.committed + '/' + summary.steps.total + ' 步'}
					</span>
				)}
				<span>{online ? hint : '重连中，显示上次记录'}</span>
			</button>
			{expanded && (
				<div className={s.events}>
					<div>
						<strong>本轮活动</strong>
						{!view.activity.length && <p>尚无工具活动</p>}
						{view.activity.map((a, i) => (
							<p key={i}>
								<time>{new Date(a.at).toLocaleTimeString()}</time>
								{a.label} · {a.status}
							</p>
						))}
					</div>
					{summary && (
						<div>
							<strong>任务时间线</strong>
							{events?.length ? (
								events.map((a, i) => (
									<p key={i}>
										<time>{new Date(a.at).toLocaleTimeString()}</time>
										{eventLabel(a.label)}
									</p>
								))
							) : (
								<p>{history.isFetching ? '正在同步' : '暂无活动'}</p>
							)}
						</div>
					)}
				</div>
			)}
		</div>
	);
}
