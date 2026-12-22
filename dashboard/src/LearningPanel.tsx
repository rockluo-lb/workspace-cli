import { Pagination, Select, Tag, Typography } from 'antd';
import { useState } from 'react';
import type { LearningEvent, LearningItem } from '../../src/contracts/learning';
import s from './Palace.module.css';
const actions: Record<LearningEvent['action'], string> = {
	'finding': '记录问题',
	'verified': '验证修复',
	'correction': '生成纠正建议',
	'distill': '建议沉淀',
	'pause': '暂停使用',
	'counterexample': '登记反例',
	'restore': '恢复使用',
	'accept': '采纳建议',
	'reject': '拒绝建议',
	'undo': '撤销裁决',
	'track-file': '关联文件',
	'track-dependency': '关联依赖',
};
const labels = { pending: '待审核', observing: '观察中', accepted: '已采纳', rejected: '已拒绝' };
const kinds = { decision: '项目决策', review: '交接与修复', finding: '问题与偏差', files: '关联文件' };
const statuses = { pending: '候选', approved: '已批准', rejected: '已拒绝' };
const size = 8;
export default function LearningPanel({ items }: { items: LearningItem[] }) {
	const [filter, setFilter] = useState('all');
	const [kind, setKind] = useState('all');
	const [page, setPage] = useState(1);
	const shown = items.filter(
		(item) =>
			(kind === 'all' || kind === item.kind) &&
			(filter === 'all' ||
				filter === item.status ||
				(item.paused && filter === 'paused') ||
				(filter === 'signals' && (item.paused || item.state !== 'observing')))
	);
	const current = Math.min(page, Math.max(1, Math.ceil(shown.length / size)));
	return (
		<section>
			<div className={s.row}>
				<h2>学习记录 · {shown.length} 条</h2>
				<Select
					aria-label="经验分类"
					value={kind}
					onChange={(value) => {
						setKind(value);
						setPage(1);
					}}
					options={[
						{ value: 'all', label: '全部分类' },
						...Object.entries(kinds).map(([value, label]) => ({ value, label })),
					]}
				/>
				<Select
					aria-label="复盘范围"
					style={{ minWidth: 155 }}
					value={filter}
					onChange={(value) => {
						setFilter(value);
						setPage(1);
					}}
					options={[
						...Object.entries(statuses).map(([value, label]) => ({ value, label })),
						{ value: 'signals', label: '纠正建议与失效项' },
						{ value: 'paused', label: '仅待复核' },
						{ value: 'all', label: '全部项目经验' },
					]}
				/>
			</div>
			<small>同一工单只计一次。仅已批准且有效的经验可供其他任务检索。采纳纠正建议后仍需单独批准经验。</small>
			{!shown.length && <p>当前没有匹配的记录。</p>}
			{shown.slice((current - 1) * size, current * size).map((item) => (
				<div className={s.item} key={item.revision}>
					<Tag>{kinds[item.kind]}</Tag>
					<Tag color={item.status === 'approved' ? 'green' : 'default'}>{statuses[item.status]}</Tag>
					{(item.paused || item.state !== 'observing') && (
						<Tag color={item.paused ? 'red' : 'blue'}>
							{item.paused ? '暂停 · 待复核' : labels[item.state]}
						</Tag>
					)}
					<b>{item.text}</b>
					<p>
						{item.tasks.length} 张工单 · {item.verified.length} 次独立验证 · {item.tasks.join('、')}
					</p>
					{item.suggestion && (
						<details>
							<summary>查看建议与说明</summary>
							{item.suggestion}
						</details>
					)}
					{item.distill && !item.paused && item.state !== 'rejected' && (
						<p>可另立任务，将验证方法整理为 Skill、回归测试或 CLI 检查。</p>
					)}
					{item.blocked.map((reason) => (
						<p key={reason}>请先核对关联项 · {reason}</p>
					))}
					<details>
						<summary>来源、版本与操作</summary>
						{item.sources.map((source, i) => (
							<div key={i}>
								<small>{source}</small>
							</div>
						))}
						{item.history.map((e) => (
							<div key={e.version}>
								v{e.version} · {actions[e.action]} · {e.source} {e.detail}{' '}
								<small>{new Date(e.time).toLocaleString()}</small>
							</div>
						))}
						{item.actions
							.filter((action) => !['counterexample', 'track-file', 'track-dependency'].includes(action))
							.map((action) => (
								<div className={s.command} key={action}>
									<b>{actions[action]}</b>
									<Typography.Text code copyable>
										{'vibe memory revise --action ' + action + ' --revision ' + item.revision}
									</Typography.Text>
								</div>
							))}
					</details>
				</div>
			))}
			<Pagination
				hideOnSinglePage
				showSizeChanger={false}
				current={current}
				pageSize={size}
				total={shown.length}
				onChange={setPage}
			/>
		</section>
	);
}
