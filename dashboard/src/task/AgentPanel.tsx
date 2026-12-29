import type { Task } from '../../../src/contracts/dashboard';
import { devLabel } from '../../../src/contracts/dev';
import { groupAgents, type TaskAttempt } from '../../../src/contracts/task-activity';
import { label, statusLabels } from '../shared/taskLabels';
import s from './AgentPanel.module.css';

function assignment(a: TaskAttempt) {
	return (a.step ? '第 ' + a.step + ' 步' : label(a.role)) + (a.objective ? ' · ' + a.objective : '');
}
function result(a: TaskAttempt) {
	if (a.current === false && a.verdict) return '历史 · ' + label(a.verdict);
	return a.stoppedAt ? '已停止' : a.verdict ? label(a.verdict) : a.active ? '已派发' : '未收到回执';
}
const actions = { CREATE: '新建', RESUME: '复用', REPLACE: '接替' };

export function AgentPanel({ task }: { task: Task }) {
	const groups = groupAgents(task.attempts);
	if (!groups.length) return null;
	const active = task.attempts.find((a) => a.active);
	const lead = task.pendingDecision
		? '等待人工决定'
		: active
			? '等待' + (active.dev ? devLabel(active.dev) : label(active.role)) + '回执'
			: statusLabels[task.displayStatus];
	return (
		<section className={s.panel} aria-label="Agent 协作">
			<header>
				<h2>Agent 协作</h2>
				<span>Lead · {lead}</span>
			</header>
			<div className={s.grid}>
				{groups.map(({ owner, attempts }) => {
					const latest = attempts[0];
					const sessions = new Set(attempts.map((a) => a.sessionRef).filter(Boolean));
					return (
						<details key={owner} className={s.agent} data-active={latest.active}>
							<summary>
								<span className={s.line}>
									<strong>
										{latest.dev
											? devLabel(owner)
											: owner === 'reviewer'
												? '独立评审'
												: label(owner)}
									</strong>
									<span className={s.state} data-verdict={latest.verdict}>
										{result(latest)}
									</span>
								</span>
								<span className={s.objective}>{assignment(latest)}</span>
								<span className={s.meta}>
									{attempts.length} 次派发{sessions.size > 0 && ' · ' + sessions.size + ' 个会话'} ·
									查看记录
								</span>
							</summary>
							{attempts.map((a) => {
								const at = a.dispatchedAt ?? a.acceptedAt;
								const step = task.plan?.steps.find((step) => step.id === a.step);
								return (
									<div key={a.id} className={s.record}>
										<div>
											{assignment(a)} · {result(a)}
										</div>
										<small>
											{at && new Date(at).toLocaleString()} {a.devAction && actions[a.devAction]}{' '}
											{a.sessionRef && ' · 会话 ' + a.sessionRef}
										</small>
										{a.checks && (
											<div>
												检查通过 {a.checks.passed}/{a.checks.total}
											</div>
										)}
										{step?.sha && a.verdict === 'pass' && (
											<div>
												步骤提交 <code>{step.sha.slice(0, 8)}</code>
											</div>
										)}
										{a.notes[0] && <div>{a.notes[0]}</div>}
									</div>
								);
							})}
						</details>
					);
				})}
			</div>
		</section>
	);
}
