import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Input, Pagination, Select, Tag } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { knowledgeMeta, sameKnowledgeTopic } from '../../../src/contracts/knowledge';
import type { LearningItem } from '../../../src/contracts/learning';
import { overview } from '../api/tasks';
import { KnowledgeEditor } from './KnowledgeEditor';
import { KnowledgeWriter } from './KnowledgeWriter';
import LearningPanel from './LearningPanel';
import { MemoryButton } from './MemoryButton';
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
	for (const item of items) for (const key of new Set(tasks(item))) counts.set(key, (counts.get(key) ?? 0) + 1);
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
					{list.slice((current - 1) * pageSize, current * pageSize).map((item) => {
						const { id, status, revision } = item;
						const meta = item.knowledge!;
						const related = items.filter(
							(r) =>
								r.id !== id &&
								r.status !== 'rejected' &&
								r.knowledge &&
								sameKnowledgeTopic(r.knowledge, meta)
						);
						const sources = items.filter((r) => item.sources.includes(r.id));
						const verified = new Set([...item.verified, ...sources.flatMap((r) => r.verified)]).size;
						const references = [...new Set(item.sources)].filter(
							(source) => !sources.some((r) => r.id === source)
						);
						const decision = { type: 'lesson' as const, id, workspace, revision };
						return (
							<article key={id} className={s.knowledge}>
								<div className={s.heading}>
									<div className={s.tags}>
										<Tag color="blue">{meta.category}</Tag>
										{meta.module && <Tag>{meta.module}</Tag>}
										<span>{item.tasks.join('、')}</span>
										{meta.target && !meta.published && (
											<Tag>
												{meta.strategy === 'replace'
													? '精确覆盖'
													: meta.strategy === 'append'
														? '定点追加'
														: '宿主重写'}
											</Tag>
										)}
										{verified > 0 && <Tag color="green">来源已验证 · {verified} 个任务</Tag>}
										{item.paused && <Tag color="orange">需复核</Tag>}
										<span>{sources.length + references.length} 条来源</span>
									</div>
									<span>{meta.target ?? '本地项目记忆'}</span>
								</div>
								<h3>{meta.title}</h3>
								{status === 'pending' && related.length > 0 && (
									<details className={s.trace}>
										<summary>同一场景有 {related.length} 条不同记录，请对照后再决定</summary>
										{related.map((r) => (
											<p key={r.id}>
												{r.status === 'approved' ? '已采纳' : '待决策'} · {r.text}（
												{r.knowledge?.boundary}）
											</p>
										))}
									</details>
								)}
								<dl className={s.rule}>
									<dt>适用场景</dt>
									<dd>{meta.scenario}</dd>
									<dt>执行规则</dt>
									<dd>
										<strong>{item.text}</strong>
									</dd>
									<dt>适用边界</dt>
									<dd>{meta.boundary ?? '未说明'}</dd>
									<dt>验证方法</dt>
									<dd>{meta.verification ?? '未说明'}</dd>
									<dt>项目依据</dt>
									<dd>{meta.comparison}</dd>
								</dl>
								<footer className={s.heading}>
									<details className={s.trace}>
										<summary>查看原始证据</summary>

										{item.blocked.map((reason) => (
											<p key={reason}>{reason}</p>
										))}
										{references.map((ref) => (
											<p key={ref}>{ref}</p>
										))}
										{sources.map((r) => (
											<details key={r.id}>
												<summary>
													{r.tasks.join('、')} · {r.text.slice(0, 38)}
												</summary>
												<p>{r.text}</p>
												<p>{r.suggestion}</p>
												<small>{r.sources.join(' · ')}</small>
											</details>
										))}
									</details>
									<div className={s.controls}>
										{meta.published && <Tag color="green">已写入项目</Tag>}
										{!item.paused && status !== 'rejected' && (
											<KnowledgeWriter key={revision} workspace={workspace} item={item} />
										)}
										{!meta.published && status !== 'rejected' && (
											<MemoryButton decision={{ ...decision, status: 'rejected' }}>
												忽略
											</MemoryButton>
										)}
										{status === 'pending' &&
											!meta.published &&
											!item.paused &&
											item.state !== 'rejected' && (
												<KnowledgeEditor workspace={workspace} item={item} />
											)}
										{status !== 'approved' && (
											<MemoryButton
												type={meta.anchor ? 'default' : 'primary'}
												disabled={item.paused || item.state === 'rejected'}
												decision={{ ...decision, status: 'approved' }}
											>
												批准复用
											</MemoryButton>
										)}
									</div>
								</footer>
							</article>
						);
					})}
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
