import type { Task } from '../../../../src/contracts/dashboard';
import { devLabel } from '../../../../src/contracts/dev';
import s from './WorkflowPanel.module.css';
import { localFixStatus, repairCriteria, repairStatus } from './workflowProgress';

type RepairProps = { task: Task; syncing: boolean; onTodos: (token: string) => void };
function LocalRepairs({ task, syncing, onTodos }: RepairProps) {
	const fixes = task.fixes;
	if (!fixes?.length) return null;
	const pending = fixes.find((f) => !f.sha);
	return (
		<details className={s.repairs}>
			<summary>
				轻量修复 · 已提交 {fixes.filter((f) => f.sha).length}/{fixes.length} 项
				<span>
					{syncing ? '同步中' : pending ? pending.id + ' · ' + localFixStatus(task, pending) : '局部检查通过'}
				</span>
			</summary>
			{fixes
				.slice()
				.reverse()
				.map((f) => {
					const todo = task.todos.findIndex((t) => t.token === f.todoToken);
					return (
						<div key={f.id}>
							<b>{f.id}</b>
							<details>
								<summary>{f.commitMessage.split(': ').slice(1).join(': ') || f.commitMessage}</summary>
								<div>{f.description}</div>
								<div>
									{new Date(f.createdAt).toLocaleString('zh-CN')} ·{' '}
									{f.dev ? devLabel(f.dev) : '宿主 Agent'}
								</div>
								{f.expectedFiles.map((file) => (
									<div key={file}>{file}</div>
								))}
								{f.checks?.map((c, i) => (
									<div key={i}>
										{c.code === 0 ? '通过' : '失败'} · {c.command}
									</div>
								))}
								{f.note && <div>验证记录 · {f.note}</div>}
								{f.sha && <div>提交 · {f.sha}</div>}
							</details>
							{f.reviewSource && <span>评审问题 {f.reviewSource.findingIds.join('、')}</span>}
							{f.acceptanceIds?.join('、')}
							{todo >= 0 && (
								<button type="button" onClick={() => onTodos(task.todos[todo].token)}>
									TODO #{String(todo + 1).padStart(2, '0')} ↗
								</button>
							)}
							<strong>{syncing ? '同步中' : localFixStatus(task, f)}</strong>
						</div>
					);
				})}
		</details>
	);
}
export function Repairs(props: RepairProps) {
	return (
		<>
			<LocalRepairs {...props} />
			<StepRepairs {...props} />
		</>
	);
}
function StepRepairs({ task, syncing, onTodos }: RepairProps) {
	const fixes = task.plan?.steps.filter((step) => step.origin === 'fix') ?? [];
	if (!fixes.length) return null;
	const current =
		fixes.find((step) => step.id === task.currentStep && step.status !== 'committed') ??
		fixes.find((step) => step.status !== 'committed') ??
		fixes.at(-1)!;
	return (
		<details className={s.repairs}>
			<summary>
				修复记录 · 已提交 {fixes.filter((step) => step.status === 'committed').length}/{fixes.length} 步
				<span>
					第 {current.id} 步 · {syncing ? '同步中' : repairStatus(task, current)}
				</span>
			</summary>
			{fixes.map((step) => {
				const todo = task.todos.findIndex((item) => item.token === step.todoToken);
				const criteria = repairCriteria(task, step);
				return (
					<div key={step.id}>
						<b>第 {step.id} 步</b>
						<span>{step.title}</span>
						{step.reviewSource && <span>评审问题 {step.reviewSource.findingIds.join('、')}</span>}
						{criteria.length > 0 && <span>{criteria.join('、')}</span>}
						{todo >= 0 && (
							<button type="button" onClick={() => onTodos(task.todos[todo].token)}>
								TODO #{String(todo + 1).padStart(2, '0')} ↗
							</button>
						)}
						<strong>{syncing ? '同步中' : repairStatus(task, step)}</strong>
					</div>
				);
			})}
		</details>
	);
}
