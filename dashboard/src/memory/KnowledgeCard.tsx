import { Tag } from 'antd';
import type { LearningItem } from '../../../src/contracts/learning';
import { KnowledgeEditor } from './KnowledgeEditor';
import { KnowledgeWriter } from './KnowledgeWriter';
import { MemoryButton } from './MemoryButton';
import s from './Palace.module.css';
export function KnowledgeCard({
	item,
	workspace,
	byId,
	topic,
}: {
	item: LearningItem;
	workspace: string;
	byId: ReadonlyMap<string, LearningItem>;
	topic: LearningItem[];
}) {
	const { id, status, revision } = item;
	const meta = item.knowledge!;
	const related = topic.filter((r) => r.id !== id);
	const sources = [...new Set(item.sources)].flatMap((id) => byId.get(id) ?? []);
	const verified = new Set([...item.verified, ...sources.flatMap((r) => r.verified)]).size;
	const references = [...new Set(item.sources)].filter((source) => !byId.has(source));
	const decision = { type: 'lesson' as const, id, workspace, revision };
	return (
		<article className={s.knowledge}>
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
							{r.status === 'approved' ? '已采纳' : '待决策'} · {r.text}（{r.knowledge?.boundary}）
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
						<MemoryButton decision={{ ...decision, status: 'rejected' }}>忽略</MemoryButton>
					)}
					{status === 'pending' && !meta.published && !item.paused && item.state !== 'rejected' && (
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
}
