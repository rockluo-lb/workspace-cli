import { Tag, Timeline } from 'antd';
import type { Task } from '../../../src/contracts/dashboard';
import { devLabel } from '../../../src/contracts/dev';
import { Disclosure } from '../shared/Disclosure';
import s from '../shared/style.module.css';
import { eventLabel, label } from '../shared/taskLabels';
import { Lines } from './TaskText';
export function HostTools({ items, hosts }: { items: Task['hostUsage']; hosts?: string[] }) {
	const total = items.reduce((sum, item) => sum + item.count, 0);
	const labels = { skill: '技能', mcp: 'MCP', tool: '其他工具' } as const;
	return (
		<>
			{!!hosts?.length && <p>已参与宿主 · {hosts.join('、')}</p>}
			{!total && <p>尚未收到宿主调用记录。已配置的工具不计入调用次数。</p>}
			{(['skill', 'mcp', 'tool'] as const).map((kind) => {
				const entries = items
					.filter((item) => item.kind === kind)
					.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
				if (!entries.length) return null;
				return (
					<div key={kind}>
						<strong>
							{labels[kind]} · {entries.reduce((sum, i) => sum + i.count, 0)} 次
						</strong>
						{entries.map((item) => (
							<p key={item.source + ':' + item.name} style={{ overflowWrap: 'anywhere' }}>
								<Tag>{item.source === 'claude' ? 'Claude 会话' : '宿主上报'}</Tag>
								{item.name} × {item.count}
							</p>
						))}
					</div>
				);
			})}
			<small>仅统计已记录的主会话调用，不代表执行成功。</small>
		</>
	);
}

export function Activity({ task }: { task: Task }) {
	const devActions = { CREATE: '新建', RESUME: '复用', REPLACE: '替换' };
	const coding = task.attempts.filter((a) => a.devAction);
	const attempts = task.attempts.map((a) => (
		<article key={a.id}>
			<b>{a.dev ? devLabel(a.dev) + ' · 步骤 ' + a.step : label(a.role)}</b>
			{a.devAction && (
				<Tag color={a.devAction === 'RESUME' ? 'green' : 'blue'}>{devActions[a.devAction]}</Tag>
			)}{' '}
			<Tag>{a.verdict ? '收到结果 · ' + label(a.verdict) : a.stoppedAt ? '已停止' : '已派发'}</Tag>
			{a.current === false && <Tag>历史回执</Tag>}
			<Disclosure title={a.notes.length ? `查看详情 · ${a.notes.length} 条建议` : '查看派发详情'}>
				{a.sessionRef && (
					<p>
						会话标识 · {a.sessionRef} · {a.incremental ? '提供增量简报' : '完整简报'}
					</p>
				)}
				<small>派发 ID · {a.id}</small>
				<Lines title="问题和建议" items={a.notes} />
			</Disclosure>
		</article>
	));
	return (
		<div className={s.grid}>
			<div>
				<h2>派发与评审记录</h2>
				{!!coding.length && (
					<p>
						编码派发 {coding.length} 次 · 复用 {coding.filter((a) => a.devAction === 'RESUME').length} 次 ·
						替换 {coding.filter((a) => a.devAction === 'REPLACE').length} 次
					</p>
				)}
				<Lines title="最近评分" items={task.scores} />
				{!attempts.length && <p>暂无派发记录</p>}
				{attempts.slice(0, 3)}
				{attempts.length > 3 && (
					<Disclosure title={`更早的派发 · ${attempts.length - 3}`}>{attempts.slice(3)}</Disclosure>
				)}
			</div>
			<TaskTimeline task={task} />
		</div>
	);
}
export function TaskTimeline({ task }: { task: Task }) {
	const events = task.timeline.map((e) => ({
		content: (
			<>
				{eventLabel(e.label)}
				<br />
				<time>{new Date(e.at).toLocaleString()}</time>
			</>
		),
	}));
	return (
		<div>
			<h2>时间线</h2>
			<Timeline items={events.slice(0, 5)} />
			{events.length > 5 && (
				<Disclosure title={`更早的活动 · ${events.length - 5}`}>
					<Timeline items={events.slice(5)} />
				</Disclosure>
			)}
		</div>
	);
}
