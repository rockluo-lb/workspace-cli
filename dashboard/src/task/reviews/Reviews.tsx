import { Button, Empty, Pagination, Tag } from 'antd';
import { useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import type { ReviewStage } from '../../../../src/contracts/review-history';
import { label } from '../../shared/taskLabels';
import { Development } from './Development';
import { FindingDrawer } from './FindingDrawer';
import s from './Reviews.module.css';

const filters = { all: '全部', open: '待处理', unknown: '待核实', resolved: '已解决' };
const rank = { open: 0, unknown: 1, resolved: 2 };
const states = { open: '待处理', unknown: '待核实', resolved: '已解决' };
const colors = { open: 'red', unknown: 'orange', resolved: 'green' };
const size = 6;
export function Reviews({ task, onTodo }: { task: Task; onTodo: (token: string) => void }) {
	const [stage, setStage] = useState<ReviewStage['role']>();
	const [status, setStatus] = useState<keyof typeof filters>('all');
	const [page, setPage] = useState(1);
	const entries = task.reviews.flatMap((group) => group.findings.map((item) => ({ group, item })));
	const [selected, setSelected] = useState<string>();
	const detail = entries.find(({ item }) => item.key === selected);
	const scoped = entries.filter(({ group }) => !stage || stage === group.role);
	const visible = scoped
		.filter(({ item }) => status === 'all' || item.state === status)
		.sort(
			(a, b) =>
				rank[a.item.state] - rank[b.item.state] ||
				b.group.rounds[b.item.rounds.at(-1)! - 1].at.localeCompare(a.group.rounds[a.item.rounds.at(-1)! - 1].at)
		);
	const current = Math.min(page, Math.max(1, Math.ceil(visible.length / size)));
	const count = (state: keyof typeof states) => entries.filter((x) => x.item.state === state).length;
	return (
		<section className={s.section}>
			<div className={s.metrics}>
				<div>
					开发步骤已提交
					<strong>
						{task.steps.committed} / {task.steps.total}
					</strong>
				</div>
				<div>
					评审发现<strong>{entries.length}</strong>
				</div>
				<div>
					待处理<strong className={count('open') ? s.red : undefined}>{count('open')}</strong>
				</div>
				<div>
					已解决<strong className={s.green}>{count('resolved')}</strong>
				</div>
			</div>
			<div className={s.heading}>
				<h2>评审结果</h2>
				<small>选择阶段筛选问题，再次点击查看全部</small>
			</div>
			<div className={s.stages}>
				{task.reviews.map((group) => {
					const last = group.rounds.at(-1);
					const active = task.attempts.some(
						(a) => a.role === group.role && a.active && !a.acceptedAt && !a.stoppedAt
					);
					const historical = last?.current === false;
					const verdict = active
						? '评审中'
						: !last
							? '暂无结论'
							: (historical ? '历史 · ' : '最近 · ') + label(last.verdict);
					return (
						<button
							key={group.role}
							type="button"
							aria-pressed={stage === group.role}
							onClick={() => {
								setStage(stage === group.role ? undefined : group.role);
								setPage(1);
								setStatus('all');
							}}
						>
							<div className={s.heading}>
								<b>{label(group.role)}</b>
								<Tag
									color={
										active
											? 'processing'
											: !last || historical
												? 'default'
												: last.verdict === 'pass'
													? 'green'
													: 'orange'
									}
								>
									{verdict}
								</Tag>
							</div>
							<span>
								{group.rounds.length} 轮回执 · {group.findings.length} 个问题 · 已解决{' '}
								{group.findings.filter((f) => f.state === 'resolved').length} 个
							</span>
							{last && !active && last.verdict !== 'pass' && last.questions[0] && (
								<p className={s.clamp}>{last.questions[0]}</p>
							)}
							{!!last?.unreviewed.length && <p>上轮仍有 {last.unreviewed.length} 项未评审</p>}
						</button>
					);
				})}
			</div>
			<div className={s.heading}>
				<h2>{stage ? label(stage) + ' · ' : ''}评审发现</h2>
				<div className={s.filters}>
					{(Object.keys(filters) as (keyof typeof filters)[]).map((key) => (
						<button
							type="button"
							key={key}
							aria-pressed={key === status}
							onClick={() => {
								setStatus(key);
								setPage(1);
							}}
						>
							{filters[key]}{' '}
							{key === 'all' ? scoped.length : scoped.filter((x) => x.item.state === key).length}
						</button>
					))}
				</div>
			</div>
			{status === 'unknown' && <p>缺少明确复审结论或仅有历史回执，暂不计入已解决。</p>}
			{!visible.length && (
				<Empty
					image={Empty.PRESENTED_IMAGE_SIMPLE}
					description={entries.length ? '当前筛选下没有问题' : '暂无评审问题记录'}
				/>
			)}
			{visible.slice((current - 1) * size, current * size).map(({ item, group }) => (
				<article key={item.key} className={s.card}>
					<div className={s.meta}>
						<Tag color={colors[item.state]}>{states[item.state]}</Tag>
						{label(group.role)} · 第 {item.rounds[0]} 轮发现 {item.step && <span>第 {item.step} 步</span>}
					</div>
					<h3 className={s.clamp}>{item.problem}</h3>
					{item.impact && <p className={s.clamp}>影响 · {item.impact}</p>}
					<p className={s.clamp}>建议 · {item.suggestedChange}</p>
					<div className={s.heading}>
						<small>
							{item.resolvedIn
								? '第 ' + item.resolvedIn + ' 轮确认解决'
								: item.state === 'unknown'
									? '缺少可核实的解决记录'
									: '尚未确认解决'}
							{item.repairSteps.length + item.fixIds.length > 0 &&
								' · 关联修复 ' + (item.repairSteps.length + item.fixIds.length) + ' 项'}
						</small>
						<Button type="link" size="small" onClick={() => setSelected(item.key)}>
							查看处理过程 →
						</Button>
					</div>
				</article>
			))}
			<Pagination
				size="small"
				current={current}
				total={visible.length}
				pageSize={size}
				onChange={setPage}
				hideOnSinglePage
				showSizeChanger={false}
			/>
			<Development task={task} onTodo={onTodo} />
			{detail && (
				<FindingDrawer
					{...detail}
					task={task}
					close={() => setSelected(undefined)}
					onTodo={(token) => {
						setSelected(undefined);
						onTodo(token);
					}}
				/>
			)}
		</section>
	);
}
