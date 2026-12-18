import { Checkbox, Drawer, Tag } from 'antd';
import { useState } from 'react';
import type { Task } from '../../src/contracts/dashboard';
import { client, submitTodo } from './api';
import { Disclosure } from './Disclosure';
import s from './style.module.css';
import { label } from './taskLabels';

type Item = Task['todos'][number];
export function TodoList({
	open,
	onOpenChange,
	task,
	workspace,
	notify,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	task: Task;
	workspace: string;
	notify: (text: string, ok: boolean) => void;
}) {
	const [busy, setBusy] = useState(false);
	if (!task.todos.length) return null;
	const pending = task.todos.filter((i) => !i.completion);
	const completed = task.todos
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
	function row(item: Item) {
		const done = item.completion;
		const gap = item.kind === 'design-gap';
		return (
			<article key={item.token} className={s.todo}>
				<Checkbox
					checked={!!done}
					disabled={busy || item.historical}
					onChange={() => void toggle(item)}
					aria-label={(done ? '恢复待确认' : '确认并完成') + ' ' + item.observed}
				/>
				<div>
					<Tag color={done ? 'default' : gap ? 'orange' : 'volcano'}>{gap ? '设计稿缺失' : '实现偏差'}</Tag>
					{item.observed}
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
							来源 · {label(item.stage)} {item.source}
						</div>
						{item.evidence && <div>依据 · {item.evidence}</div>}
					</Disclosure>
				</div>
			</article>
		);
	}
	return (
		<>
			<button
				type="button"
				className={s.todoTrigger}
				aria-expanded={open}
				aria-haspopup="dialog"
				aria-label={`展开 TODO List，待确认 ${pending.length} 项`}
				onClick={() => onOpenChange(true)}
			>
				<span>TODO List</span>
				<b data-pending={pending.length > 0}>{pending.length}</b>
			</button>
			<Drawer
				placement="left"
				size="min(420px, 100vw)"
				open={open}
				onClose={() => onOpenChange(false)}
				title={
					<span>
						TODO List <Tag color={pending.length ? 'orange' : 'green'}>待确认 {pending.length}</Tag>
					</span>
				}
			>
				{pending.length > 0 && <small>确认并处理后勾选完成。归档不会替代任务审批或验收。</small>}
				{pending.filter((t) => t.kind === 'design-gap').map(row)}
				{pending.filter((t) => t.kind === 'implementation').map(row)}
				{!!completed.length && (
					<Disclosure title={'已完成 · ' + completed.length + ' 项'}>{completed.map(row)}</Disclosure>
				)}
			</Drawer>
		</>
	);
}
