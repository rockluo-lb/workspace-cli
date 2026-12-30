import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Input, Pagination, Select } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { knowledgeMeta, knowledgeTopic } from '../../../src/contracts/knowledge';
import type { LearningItem } from '../../../src/contracts/learning';
import { overview } from '../api/tasks';
import { KnowledgeCard } from './KnowledgeCard';
import LearningPanel from './LearningPanel';
import s from './Palace.module.css';

const filters = { pending: '待决策', approved: '已采纳', rejected: '已忽略', raw: '原始记录' };
type Filter = keyof typeof filters;
const pageSize = 8;
export function KnowledgePanel({
	items,
	scoped,
	workspace,
}: {
	items: LearningItem[];
	scoped: LearningItem[];
	workspace: string;
}) {
	const [params, setParams] = useSearchParams();
	const selected = params.getAll('task');
	const { data } = useQuery({ queryKey: ['overview', window.location.origin], queryFn: overview, staleTime: 30000 });
	const titles = new Map(
		[...(data?.tasks ?? []), ...(data?.playgrounds ?? [])]
			.filter((t) => t.workspace === workspace)
			.map((t) => [t.jiraKey, t.title])
	);
	const tasks = (item: LearningItem) => (item.tasks.length ? item.tasks : ['未关联任务']);
	const counts = new Map<string, number>();
	const byId = new Map<string, LearningItem>();
	const topics = new Map<string, LearningItem[]>();
	for (const item of items) {
		byId.set(item.id, item);
		for (const key of new Set(tasks(item))) counts.set(key, (counts.get(key) ?? 0) + 1);
		if (!item.knowledge || item.status === 'rejected') continue;
		const key = knowledgeTopic(item.knowledge);
		const group = topics.get(key) ?? [];
		group.push(item);
		topics.set(key, group);
	}
	const knowledge = scoped.filter((i) => i.knowledge);
	const raw = scoped.filter((i) => !i.knowledge);
	const [filter, setFilter] = useState<Filter>('pending');
	const [category, setCategory] = useState('');
	const [search, setSearch] = useState('');
	const [page, setPage] = useState(1);
	const visible = knowledge.filter(
		(i) =>
			(!category || i.knowledge?.category === category) &&
			[
				i.text,
				i.knowledge?.module,
				i.knowledge?.title,
				i.knowledge?.scenario,
				i.knowledge?.target,
				i.knowledge?.boundary,
				i.knowledge?.verification,
				i.knowledge?.comparison,
			]
				.join(' ')
				.toLowerCase()
				.includes(search.trim().toLowerCase())
	);
	const list = visible.filter((i) => i.status === filter);
	const current = Math.min(page, Math.max(1, Math.ceil(list.length / pageSize)));
	const change = (value: Filter) => {
		setFilter(value);
		setPage(1);
	};
	return (
		<section className={s.inbox}>
			<div className={s.tags} style={{ marginBottom: 12 }}>
				<strong>来源任务</strong>
				<Select
					mode="multiple"
					allowClear
					aria-label="来源任务"
					placeholder="全部任务"
					style={{ width: 'min(100%, 480px)' }}
					maxTagCount="responsive"
					value={selected}
					options={Array.from(counts, ([key, count]) => ({
						value: key,
						label: [key, titles.get(key), count + ' 条'].filter(Boolean).join(' · '),
					}))}
					onChange={(keys: string[]) => {
						const next = new URLSearchParams(params);
						next.delete('task');
						for (const key of keys) next.append('task', key);
						setParams(next, { replace: true });
						setPage(1);
					}}
				/>
			</div>
			<div className={s.heading}>
				<div className={s.filters}>
					{(Object.keys(filters) as Filter[]).map((key) => (
						<button key={key} type="button" aria-pressed={key === filter} onClick={() => change(key)}>
							{filters[key]}{' '}
							<span>{key === 'raw' ? raw.length : visible.filter((i) => i.status === key).length}</span>
						</button>
					))}
				</div>
				{filter !== 'raw' && (
					<div className={s.controls}>
						<Select
							aria-label="知识类型"
							value={category}
							onChange={(value) => {
								setCategory(value);
								setPage(1);
							}}
							options={['', ...knowledgeMeta.shape.category.options].map((value) => ({
								value,
								label: value || '全部类型',
							}))}
						/>
						<Input
							allowClear
							placeholder="搜索知识或模块"
							aria-label="搜索知识"
							value={search}
							onChange={(e) => {
								setSearch(e.target.value);
								setPage(1);
							}}
						/>
					</div>
				)}
			</div>
			{filter === 'raw' ? (
				<LearningPanel key={selected.join(',')} workspace={workspace} items={raw} />
			) : (
				<>
					<p className={s.hint}>
						仅本地复用的知识保存在当前项目记忆库，后续相关任务可检索。原始记录保留问题和修复过程。
					</p>
					{!list.length && (
						<Empty
							image={Empty.PRESENTED_IMAGE_SIMPLE}
							description={
								filter === 'pending' && !category && !search
									? '暂无待决策知识，宿主复盘提炼后将在这里显示'
									: '没有匹配的知识'
							}
						>
							{filter === 'pending' && raw.length > 0 && (
								<Button onClick={() => change('raw')}>查看原始记录</Button>
							)}
						</Empty>
					)}
					{list.slice((current - 1) * pageSize, current * pageSize).map((item) => (
						<KnowledgeCard
							key={item.id}
							item={item}
							workspace={workspace}
							byId={byId}
							topic={topics.get(knowledgeTopic(item.knowledge!)) ?? []}
						/>
					))}
					<Pagination
						current={current}
						pageSize={pageSize}
						onChange={setPage}
						total={list.length}
						hideOnSinglePage
						showSizeChanger={false}
					/>
				</>
			)}
		</section>
	);
}
