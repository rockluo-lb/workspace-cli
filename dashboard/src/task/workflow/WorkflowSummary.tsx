import { useEffect, useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import { devLabel } from '../../../../src/contracts/dev';
import { decisionTitle, label } from '../../shared/taskLabels';
import s from './WorkflowPanel.module.css';
import { stages, type WorkflowProgress } from './workflowProgress';

function Elapsed({ since }: { since: string }) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
	if (!Number.isFinite(seconds)) return null;
	return (
		<time dateTime={since}>
			已派发 {Math.floor(seconds / 60)} 分 {seconds % 60} 秒
		</time>
	);
}

const actions = new Map(
	Object.entries({
		ask: '等待补充信息',
		retry: '解除阻塞后重试',
		fix: '处理修复',
		repair: '轻量修复',
		revise: '修订方案',
		commit: '提交当前步骤',
		recover: '检查未完成的改动',
		review: '确认计划',
		base: '确认开发基线',
	})
);

export function WorkflowSummary({ task, progress }: { task: Task; progress: WorkflowProgress }) {
	const { index, state, active, step, decision, blocked, reason } = progress;
	const { committed, total } = task.steps;
	const action = actions.get(task.actionKind ?? '');
	const reused = active?.sessionRef
		? task.attempts.filter((a) => a.sessionRef === active.sessionRef && a.devAction === 'RESUME').length
		: 0;
	return (
		<div className={s.summary}>
			{decision && (
				<strong>
					{decisionTitle(decision)} · {decision.reasons.map(label).join('、') || '请查看人工决策'}
				</strong>
			)}
			{reason && <strong title={reason}>{reason}</strong>}
			{(blocked || state === 'waiting') && (
				<span>下一步 · {action ?? (blocked ? '检查受阻原因' : stages[index])}</span>
			)}

			{state === 'ready' && task.actionKind === 'branch-review' && <span>上次验收通过 · 最新提交待分支评审</span>}
			{total > 0 && (
				<span>
					已提交 {committed}/{total} 步 <progress aria-label="已提交步骤" max={total} value={committed} />
				</span>
			)}
			{step && (
				<strong title={step.title}>
					{step.origin === 'fix' && '修复 · '}第 {step.id} 步 · {step.title}
				</strong>
			)}
			{state === 'running' && active && (
				<>
					<span>
						{active.dev ? devLabel(active.dev) : label(active.role)}
						{reused > 0 && ' · 会话复用 ' + reused + ' 次'}
					</span>
					{active.dispatchedAt && <Elapsed since={active.dispatchedAt} />}
				</>
			)}
		</div>
	);
}
