import { Button, Drawer, Timeline } from 'antd';
import type { Task } from '../../../../src/contracts/dashboard';
import type { ReviewFinding, ReviewStage } from '../../../../src/contracts/review-history';
import { Disclosure } from '../../shared/Disclosure';
import { label } from '../../shared/taskLabels';
import s from './Reviews.module.css';

type Props = {
	task: Task;
	group: ReviewStage;
	item: ReviewFinding;
	close: () => void;
	onTodo: (token: string) => void;
};
export function FindingDrawer({ task, group, item, close, onTodo }: Props) {
	const steps = task.plan?.steps ?? [];
	const origin = steps.find((step) => step.id === item.step);
	const repairs = steps.filter((step) => item.repairSteps.includes(step.id));
	const fixes = task.fixes?.filter((fix) => item.fixIds.includes(fix.id)) ?? [];
	const linked = [...repairs, ...fixes];
	function todo(token?: string) {
		const i = task.todos.findIndex((t) => t.token === token);
		if (i < 0) return null;
		return (
			<Button type="link" size="small" onClick={() => onTodo(task.todos[i].token)}>
				TODO #{String(i + 1).padStart(2, '0')} · {task.todos[i].completion ? '已完成' : '待确认'} ↗
			</Button>
		);
	}
	const history = item.resolvedIn ? [...item.rounds, item.resolvedIn] : item.rounds;
	return (
		<Drawer open title={label(group.role) + ' · 问题详情'} onClose={close} size="min(580px,100vw)">
			<div className={s.detail}>
				<h3>{item.problem}</h3>
				{item.trigger && <p>触发条件 · {item.trigger}</p>}
				{item.impact && <p>影响 · {item.impact}</p>}
				{item.step && (
					<p>
						涉及第 {item.step} 步 {origin?.title} {todo(origin?.todoToken)}
					</p>
				)}
				<h4>评审建议</h4>
				<p>{item.suggestedChange}</p>
				<h4>{group.role === 'plan-review' ? '计划修订' : '关联修复'}</h4>
				{item.inferredFromReview && (
					<p>根据复审记录推断 · 两轮之间仅有一次修复提交，且修复范围包含问题文件。</p>
				)}
				{!linked.length && (
					<p>
						{group.role === 'plan-review'
							? '计划问题通过修订计划处理，解决情况见下方评审过程。'
							: '未记录直接关联的修复步骤或提交。'}
					</p>
				)}
				{linked.map((row) => (
					<div className={s.repair} key={row.id}>
						<b>{'title' in row ? '第 ' + row.id + ' 步 · ' + row.title : '轻量修复 · ' + row.id}</b>
						<p>{row.description}</p>
						{row.sha ? (
							<span>
								已提交 · <code>{row.sha.slice(0, 10)}</code>
							</span>
						) : (
							<span>尚未提交</span>
						)}{' '}
						{todo(row.todoToken)}
						{'note' in row && row.note && <p>验证记录 · {row.note}</p>}
					</div>
				))}
				<h4>评审过程</h4>
				<Timeline
					items={history.map((n, i) => {
						const round = group.rounds[n - 1];
						const resolved = n === item.resolvedIn;
						return {
							color: resolved ? 'green' : 'blue',
							content: (
								<>
									<b>
										第 {n} 轮 · {resolved ? '确认解决' : i ? '仍需处理' : '发现问题'}
									</b>
									<p>
										{new Date(round.at).toLocaleString('zh-CN')} · 本轮评审{label(round.verdict)}
									</p>
								</>
							),
						};
					})}
				/>
				{item.state === 'unknown' && <p>仅保留历史记录，无法确认问题是否已解决。</p>}
				{item.file && (
					<Disclosure title="关联文件">
						<code>{item.file}</code>
					</Disclosure>
				)}
				{!!item.evidence?.length && (
					<Disclosure title={'问题证据 · ' + item.evidence.length + ' 条'}>
						{item.evidence.map((e, i) => (
							<div key={i}>
								<p>{e.observation}</p>
								<code>{e.reference}</code>
							</div>
						))}
					</Disclosure>
				)}
				<Disclosure title="回执来源">
					<p>问题编号 · {item.id ?? '未记录'}</p>
					{history.map((n) => (
						<p key={n}>
							第 {n} 轮 · {group.rounds[n - 1].attemptId}
						</p>
					))}
				</Disclosure>
			</div>
		</Drawer>
	);
}
