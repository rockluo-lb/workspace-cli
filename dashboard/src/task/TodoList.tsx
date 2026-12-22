import { Button, Checkbox, Drawer, Tag } from 'antd';
import { useState } from 'react';
import type { Task } from '../../../src/contracts/dashboard';
import { devLabel } from '../../../src/contracts/dev';
import { client } from '../api/client';
import { submitTodo } from '../api/tasks';
import { Disclosure } from '../shared/Disclosure';
import s from '../shared/style.module.css';
import { label } from '../shared/taskLabels';
import { localFixStatus, repairCriteria, repairStatus } from './workflow/workflowProgress';

type Item = Task['todos'][number];
export function TodoList({
	selectedToken,
	syncing,
	open,
	compact,
	onCompactChange,
	onOpenChange,
	task,
	workspace,
	notify,
}: {
	selectedToken?: string;
	syncing: boolean;
	open: boolean;
	compact: boolean;
	onCompactChange: (compact: boolean) => void;
	onOpenChange: (open: boolean) => void;
	task: Task;
	workspace: string;
	notify: (text: string, ok: boolean) => void;
}) {
	const [kind, setKind] = useState<Item['kind'] | 'all'>('all');
	const [priority, setPriority] = useState<NonNullable<Item['priority']> | 'all'>('all');
	const [busy, setBusy] = useState(false);
	if (!task.todos.length) return null;
	const numbered = task.todos.map((item, i) => ({ ...item, number: i + 1 }));
	const selected = numbered.find((item) => item.token === selectedToken);
	const localByToken = new Map(task.fixes?.map((f) => [f.todoToken, f]));
	const repairs = new Map(
		task.plan?.steps.filter((s) => s.origin === 'fix' && s.todoToken).map((s) => [s.todoToken, s])
	);
	const pending = numbered.filter((i) => !i.completion);
	const gaps = pending.filter((i) => i.kind === 'design-gap');
	const deviations = pending.filter((i) => i.kind === 'implementation');
	const doneAll = pending.length === 0;
	const filtered = numbered.filter(
		(item) =>
			(kind === 'all' || item.kind === kind) &&
			(priority === 'all' || (item.priority ?? 'important') === priority)
	);
	const waiting = filtered.filter((item) => !item.completion);
	const completed = filtered
		.filter((i) => i.completion)
		.sort((a, b) => b.completion!.at.localeCompare(a.completion!.at));
	async function toggle(item: Item) {
		setBusy(true);
		try {
			await submitTodo(task, workspace, item.token, !item.completion);
			await client.invalidateQueries({ queryKey: ['overview'] });
			notify(item.completion ? '已恢复待确认' : '已归档至已完成', true);
		} catch (error) {
			notify(error instanceof Error ? error.message : '更新失败', false);
			await client.invalidateQueries({ queryKey: ['overview'] });
		} finally {
			setBusy(false);
		}
	}
	function row(item: (typeof numbered)[number]) {
		const done = item.completion;
		const repair = repairs.get(item.token);
		const local = localByToken.get(item.token);
		const owner = local?.dev ?? repair?.dev ?? item.dev;
		const criteria = repair ? repairCriteria(task, repair) : [];
		const gap = item.kind === 'design-gap';
		return (
			<article key={item.token} className={s.todo}>
				<Checkbox
					checked={!!done}
					disabled={busy || syncing || item.historical}
					onChange={() => void toggle(item)}
					aria-label={(done ? '恢复待确认' : '确认并完成') + ' ' + item.observed}
				/>
				<div>
					<b className={s.todoNumber}>#{String(item.number).padStart(2, '0')}</b>
					<Tag color={done ? 'default' : gap ? 'orange' : 'volcano'}>{gap ? '设计稿缺失' : '实现偏差'}</Tag>
					{item.priority === 'blocking' && <Tag color="red">阻塞交付</Tag>}
					{item.priority === 'advisory' && <Tag>建议</Tag>}
					{(!item.priority || item.priority === 'important') && <Tag color="blue">重要</Tag>}
					{local && (
						<Tag color="purple">
							{local.id} · {syncing ? '同步中' : localFixStatus(task, local)}
						</Tag>
					)}
					{!local && repair && !done && (
						<Tag color="purple">{syncing ? '同步中' : repairStatus(task, repair)}</Tag>
					)}
					<div>{item.observed}</div>
					{repair && (
						<div>
							<small>
								关联修复 · 第 {repair.id} 步{criteria.length ? ' · ' + criteria.join('、') : ''}
							</small>
						</div>
					)}
					{owner && (
						<div>
							<small>负责人 · {devLabel(owner)}</small>
						</div>
					)}
					{done && (
						<div>
							<small>
								{done.by === 'host' ? '宿主 Agent' : '人工'} ·{' '}
								{new Date(done.at).toLocaleString('zh-CN')}
								{item.historical ? ' · 历史版本' : ''}
							</small>{' '}
							{done.note}
						</div>
					)}
					<Disclosure title="查看预期与处理建议">
						<div>预期 · {item.expected}</div>
						<div>处理建议 · {item.disposition}</div>
						<div>
							编号 · {item.id} · 来源 · {label(item.stage)} {item.source}
						</div>
						{item.evidence && <div>依据 · {item.evidence}</div>}
					</Disclosure>
				</div>
			</article>
		);
	}
	return (
		<>
			<aside className={s.todoDock} data-compact={compact || doneAll} data-done={doneAll} aria-label="任务待办">
				<button
					type="button"
					className={s.todoTrigger}
					aria-expanded={open}
					aria-haspopup="dialog"
					aria-label={
						doneAll
							? '查看已完成的 TODO List'
							: `展开 TODO List，待确认 ${pending.length} 项，设计稿缺失 ${gaps.length} 项，实现偏差 ${deviations.length} 项`
					}
					onClick={() => onOpenChange(true)}
				>
					<span className={s.todoHeading}>
						<svg
							width="20"
							height="20"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
							strokeLinejoin="round"
							aria-hidden="true"
						>
							{doneAll ? (
								<>
									<circle cx="12" cy="12" r="9" />
									<path d="m8 12 3 3 5-6" />
								</>
							) : (
								<path d="m3 6 2 2 4-4M12 6h9M3 16l2 2 4-4m3 2h9" />
							)}
						</svg>
						{doneAll ? '全部完成' : '待确认'}
						{!doneAll && <b>{pending.length}</b>}
					</span>
					{!doneAll && (
						<span className={s.todoSummary}>
							<span>
								设计稿缺失<strong>{gaps.length}</strong>
							</span>
							<span>
								实现偏差<strong>{deviations.length}</strong>
							</span>
							<span>
								查看全部 <span aria-hidden="true">→</span>
							</span>
						</span>
					)}
				</button>
				{!doneAll && (
					<button
						type="button"
						className={s.todoFold}
						aria-label={compact ? '展开待办摘要' : '收起待办摘要'}
						title={compact ? '展开待办摘要' : '收起待办摘要'}
						aria-expanded={!compact}
						onClick={() => onCompactChange(!compact)}
					>
						<svg
							width="16"
							height="16"
							viewBox="0 0 16 16"
							fill="none"
							stroke="currentColor"
							strokeWidth="1.6"
							strokeLinecap="round"
							aria-hidden="true"
						>
							<path d={compact ? 'm10 4-4 4 4 4' : 'm6 4 4 4-4 4'} />
						</svg>
					</button>
				)}
			</aside>
			<Drawer
				placement="right"
				size="min(720px, 100vw)"
				open={open}
				onClose={() => onOpenChange(false)}
				title={
					<span>
						TODO List <Tag color={pending.length ? 'orange' : 'green'}>待确认 {pending.length}</Tag>
					</span>
				}
			>
				{selected ? (
					<>
						<Button type="link" onClick={() => onOpenChange(true)}>
							← 返回待办列表
						</Button>
						{row(selected)}
					</>
				) : (
					<>
						<div className={s.todoFilters}>
							<div role="group" aria-label="按类型筛选">
								类型{' '}
								{(
									[
										['all', '全部'],
										['design-gap', '设计稿缺失'],
										['implementation', '实现偏差'],
									] as const
								).map(([value, title]) => (
									<Tag.CheckableTag
										key={value}
										checked={kind === value}
										onChange={() => setKind(value)}
									>
										{title}
									</Tag.CheckableTag>
								))}
							</div>
							<div role="group" aria-label="按优先级筛选">
								优先级{' '}
								{(
									[
										['all', '全部'],
										['blocking', '阻塞交付'],
										['important', '重要'],
										['advisory', '建议'],
									] as const
								).map(([value, title]) => (
									<Tag.CheckableTag
										key={value}
										checked={priority === value}
										onChange={() => setPriority(value)}
									>
										{title}
									</Tag.CheckableTag>
								))}
							</div>
						</div>
						{!filtered.length && <p>没有符合筛选条件的待办。</p>}
						{waiting.length > 0 && (
							<small>
								待确认 {waiting.length} 项 · 确认并处理后勾选完成。归档不会替代任务审批或验收。
							</small>
						)}
						{waiting.map(row)}
						{!!completed.length && (
							<Disclosure title={'已完成 · ' + completed.length + ' 项'}>{completed.map(row)}</Disclosure>
						)}
					</>
				)}
			</Drawer>
		</>
	);
}
