import { Empty, Input, Pagination, Select, Tag, Typography } from 'antd';
import { useState } from 'react';
import type { LearningEvent, LearningItem } from '../../../src/contracts/learning';
import { MemoryButton } from './MemoryButton';
import s from './Palace.module.css';
import { PrivateEntry } from './PrivateEntry';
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
const filters = { pending: '待审核', approved: '已批准', rejected: '已拒绝', signals: '纠正与复核', all: '全部' };
type Filter = keyof typeof filters;
function matches(item: LearningItem, filter: Filter) {
	return (
		filter === 'all' ||
		item.status === filter ||
		(filter === 'signals' && (item.paused || item.state !== 'observing'))
	);
}

export default function LearningPanel({ items, workspace }: { items: LearningItem[]; workspace: string }) {
	const project = workspace !== 'user';
	const tabs = project ? { ...filters, pending: '未处理', approved: '历史批准', rejected: '已忽略' } : filters;
	const [filter, setFilter] = useState<Filter>(
		project ? 'all' : items.some((i) => i.status === 'pending') ? 'pending' : 'all'
	);
	const [kind, setKind] = useState('all');
	const [search, setSearch] = useState('');
	const [page, setPage] = useState(1);
	const query = search.trim().toLowerCase();
	const visible = items.filter(
		(item) =>
			(kind === 'all' || item.kind === kind) &&
			(!query || [item.text, item.suggestion].some((value) => value?.toLowerCase().includes(query)))
	);
	const shown = visible
		.filter((item) => matches(item, filter))
		.sort((a, b) => b.verified.length - a.verified.length || b.tasks.length - a.tasks.length);
	const current = Math.min(page, Math.max(1, Math.ceil(shown.length / size)));
	return (
		<section className={s.inbox}>
			<div className={s.heading}>
				<div className={s.filters}>
					{(Object.keys(filters) as Filter[]).map((key) => (
						<button
							type="button"
							key={key}
							aria-pressed={key === filter}
							onClick={() => {
								setFilter(key);
								setPage(1);
							}}
						>
							{tabs[key]} <span>{visible.filter((i) => matches(i, key)).length}</span>
						</button>
					))}
				</div>
				<div className={s.controls}>
					{workspace === 'user' && <PrivateEntry />}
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
					<Input
						allowClear
						aria-label="搜索经验"
						placeholder="搜索内容或建议"
						value={search}
						onChange={(e) => {
							setSearch(e.target.value);
							setPage(1);
						}}
					/>
				</div>
			</div>
			<p className={s.hint}>
				{project
					? '原始记录仅作依据。复制提炼请求交给宿主，生成候选知识后再审核。'
					: '批准后，本机各项目的任务可检索这条经验。拒绝后停止引用，可在「已拒绝」中重新批准。'}
			</p>
			{!shown.length && (
				<Empty
					image={Empty.PRESENTED_IMAGE_SIMPLE}
					description={filter === 'pending' && !query && kind === 'all' ? '暂无待审核经验' : '暂无匹配记录'}
				/>
			)}
			{shown.slice((current - 1) * size, current * size).map((item) => {
				const { id, revision, status } = item;
				const canApprove = !item.paused && item.state !== 'rejected';
				return (
					<article className={s.lesson} key={id}>
						<div>
							<div className={s.tags}>
								<Tag color={item.kind === 'finding' ? 'gold' : 'geekblue'}>{kinds[item.kind]}</Tag>
								{item.tasks.join('、')}
								{!!item.verified.length && <Tag color="green">已验证 · {item.verified.length}</Tag>}
								{status !== filter && <Tag>{project ? tabs[status] : statuses[status]}</Tag>}
								{item.paused && <Tag color="red">已暂停</Tag>}
								{item.state !== 'observing' && <Tag>纠正建议 · {labels[item.state]}</Tag>}
							</div>
							<details className={s.evidence}>
								<summary>
									<strong>{item.text}</strong>
									{item.suggestion && <em>{item.suggestion}</em>}
									<span>查看详情</span>
								</summary>

								{item.distill && <p>可考虑整理为项目规范或回归检查。</p>}
								<b>来源与历史</b>
								{item.sources.map((source, i) => (
									<div key={i}>{source}</div>
								))}
								{item.history.map((e) => (
									<div key={e.version}>
										{new Date(e.time).toLocaleString('zh-CN')} · {actions[e.action]} · {e.source}{' '}
										{e.detail}
									</div>
								))}
							</details>
							{item.blocked.map((reason) => (
								<p key={reason}>请先核对关联项 · {reason}</p>
							))}
							{item.state === 'pending' && (
								<small>
									{project
										? '采纳纠正建议后，可交给宿主提炼。'
										: '采纳纠正建议后，仍需单独批准经验。'}
								</small>
							)}
							{item.actions.map((action) => {
								if (
									action !== 'accept' &&
									action !== 'reject' &&
									action !== 'undo' &&
									action !== 'restore'
								)
									return null;
								return (
									<MemoryButton
										key={action}
										size="small"
										type="link"
										decision={{ type: 'correction', workspace, revision, action }}
									>
										{actions[action]}
									</MemoryButton>
								);
							})}
						</div>
						<div className={s.controls}>
							{status !== 'rejected' && (
								<MemoryButton
									decision={{ type: 'lesson', workspace, revision, id, status: 'rejected' }}
								>
									{project ? '忽略' : '拒绝'}
								</MemoryButton>
							)}
							{project && status === 'pending' && canApprove && (
								<Typography.Text
									copyable={{
										text:
											'请在当前项目使用 vibe memory learning 核对来源 ' +
											id +
											'（' +
											item.tasks.join('、') +
											'），结合已有规范与已验证实现，用 vibe memory distill 提炼可复用的中文经验。跳过重复和一次性记录，不代为批准或改写项目文件。',
									}}
								>
									复制提炼请求
								</Typography.Text>
							)}
							{!project && status !== 'approved' && (
								<MemoryButton
									type="primary"
									confirm={
										workspace === 'user'
											? '批准后，本机其他项目也可检索此经验。确认批准？'
											: undefined
									}
									disabled={!canApprove}
									title={!canApprove ? '请先恢复使用或撤销纠正建议的拒绝决定' : undefined}
									decision={{ type: 'lesson', workspace, revision, id, status: 'approved' }}
								>
									{status === 'rejected' ? '重新批准' : '批准'}
								</MemoryButton>
							)}
						</div>
					</article>
				);
			})}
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
