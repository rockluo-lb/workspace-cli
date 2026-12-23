import { Button, Tag } from 'antd';
import type { Task } from '../../../../src/contracts/dashboard';
import { devLabel } from '../../../../src/contracts/dev';
import { Disclosure } from '../../shared/Disclosure';
import { label } from '../../shared/taskLabels';
import { localFixStatus } from '../workflow/workflowProgress';
import s from './Reviews.module.css';

type Props = { task: Task; onTodo: (token: string) => void };

export function Development({ task, onTodo }: Props) {
	const steps = task.plan?.steps ?? [];
	const fixes = task.fixes ?? [];
	if (!steps.length && !fixes.length) return null;
	const active = task.attempts.find((a) => a.role === 'coding' && a.active && !a.acceptedAt && !a.stoppedAt);
	const current = steps.find((step) => step.id === (active?.step ?? task.currentStep) && step.status !== 'committed');
	const top = current ?? steps.filter((step) => step.status === 'committed').at(-1) ?? steps[0];
	function todo(token?: string) {
		const i = task.todos.findIndex((t) => t.token === token);
		if (i < 0) return null;
		return (
			<Button type="link" size="small" onClick={() => onTodo(task.todos[i].token)}>
				TODO #{String(i + 1).padStart(2, '0')} ↗
			</Button>
		);
	}
	function row(step: (typeof steps)[number]) {
		const attempt = task.attempts.find((a) => a.role === 'coding' && a.step === step.id && a.acceptedAt);
		const checks = attempt?.checks;
		const running = active?.step === step.id;
		const issues = task.reviews.flatMap((g) => g.findings).filter((f) => f.step === step.id);
		const criteria = task.matrix.filter((m) => m.stepIds.includes(step.id));
		return (
			<details key={step.id} className={s.step}>
				<summary>
					<b>
						第 {step.id} 步 · {step.title}
					</b>{' '}
					<span>{devLabel(step.dev ?? 'business')}</span>{' '}
					<Tag
						color={
							running ? 'processing' : step.sha ? 'green' : step.status === 'failed' ? 'red' : 'default'
						}
					>
						{running ? '开发中' : label(step.status)}
					</Tag>
				</summary>
				<p>{step.description}</p>
				{step.sha && (
					<p>
						提交 · <code>{step.sha}</code>
					</p>
				)}
				{attempt && (
					<p>
						最近编码回执 · {label(attempt.verdict ?? '')}{' '}
						{checks && checks.total > 0 && ` · 检查通过 ${checks.passed}/${checks.total} 项`}
					</p>
				)}
				{issues.map((f) => (
					<p key={f.key}>评审发现 · {f.problem}</p>
				))}
				{criteria.map((m) => (
					<p key={m.id}>验收项 · {m.text}</p>
				))}
				{todo(step.todoToken)}
			</details>
		);
	}
	return (
		<section className={s.development}>
			<div className={s.heading}>
				<h2>开发记录</h2>
				<small>
					{steps.length} 个计划步骤 · {fixes.length} 次轻量修复
				</small>
			</div>
			{top && row(top)}
			{steps.length > 1 && (
				<Disclosure title={`其余步骤 · ${steps.length - 1}`}>
					{steps.filter((step) => step !== top).map(row)}
				</Disclosure>
			)}
			{!!fixes.length && (
				<Disclosure title={`轻量修复 · 已提交 ${fixes.filter((f) => f.sha).length}/${fixes.length} 项`}>
					{fixes.map((f) => (
						<details className={s.step} key={f.id}>
							<summary>
								<b>
									{f.id} · {f.commitMessage}
								</b>{' '}
								<Tag>{localFixStatus(task, f)}</Tag>
							</summary>
							<p>{f.description}</p>
							{f.sha && (
								<p>
									提交 · <code>{f.sha}</code>
								</p>
							)}
							{f.note && <p>验证记录 · {f.note}</p>}
							{todo(f.todoToken)}
						</details>
					))}
				</Disclosure>
			)}
		</section>
	);
}
