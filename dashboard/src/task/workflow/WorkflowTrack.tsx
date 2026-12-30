import { useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import { StageAgents } from './StageAgents';
import s from './WorkflowPanel.module.css';
import { returnsFor, roles, stages, type WorkflowProgress } from './workflowProgress';

function Icon({ state }: { state: keyof WorkflowProgress['labels'] }) {
	return (
		<svg
			aria-hidden="true"
			className={state === 'running' ? s.spin : undefined}
			width="19"
			height="19"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.2"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<circle cx="12" cy="12" r="9" strokeDasharray={state === 'running' ? '39 18' : undefined} />
			{(state === 'done' || state === 'ready') && <path d="m8 12 3 3 5-6" />}
			{state === 'failed' && <path d="m9 9 6 6m0-6-6 6" />}
			{state === 'decision' && <path d="M12 7v5l3 2" />}
			{(state === 'blocked' || state === 'stopped') && <path d="M10 9v6m4-6v6" />}
		</svg>
	);
}
function Rework({ task }: { task: Task }) {
	const [shown, setShown] = useState(false);
	const history = returnsFor(task);
	const latest = history[0];
	if (!latest) return null;
	return (
		<div className={s.loop}>
			<button
				type="button"
				aria-expanded={shown}
				onClick={() => setShown(!shown)}
				style={{ gridColumn: latest.to + 1 + ' / ' + (latest.from + 2) }}
			>
				<span>↶ 返工 · {history.length} 次</span>
			</button>
			{shown &&
				history.map((item) => (
					<div key={item.id}>
						{stages[item.from]} → {stages[item.to]}
						{item.note && ' · ' + item.note}
					</div>
				))}
		</div>
	);
}

export function WorkflowTrack({
	task,
	progress,
	now,
	expanded,
	onExpand,
	navigate,
}: {
	task: Task;
	progress: WorkflowProgress;
	now: number;
	expanded: number | null | undefined;
	onExpand: (stage: number | null) => void;
	navigate: (index: number) => void;
}) {
	const { index, state, step, workerState, labels } = progress;
	const groups = stages.map((): Task['attempts'] => []);
	for (const attempt of task.attempts) {
		const stage = roles.get(attempt.role);
		if (stage !== undefined) groups[stage]?.push(attempt);
	}
	return (
		<div className={s.canvas}>
			<ol className={s.track}>
				{stages.map((title, i) => {
					const attempts = groups[i]!;
					const expandable = attempts.length > 0;
					const shown = expandable && expanded === i;
					const status = i === index ? state : i < index ? 'done' : 'future';
					const repair = i === 3 && step?.origin === 'fix';
					const icon = status === 'running' && workerState !== 'running' ? 'waiting' : status;
					return (
						<li
							key={title}
							data-repair={(repair && (state === 'running' || state === 'waiting')) || undefined}
							data-state={status}
							aria-current={i === index ? 'step' : undefined}
						>
							<button
								type="button"
								className={s.node}
								aria-expanded={expandable ? shown : undefined}
								onClick={() => (expandable ? onExpand(shown ? null : i) : navigate(i))}
							>
								<b>
									<Icon state={icon} />
									{title}
								</b>
								<small>{repair && icon === 'running' ? '修复中' : labels[status]}</small>
							</button>
							{shown && (
								<StageAgents
									key={title}
									attempts={attempts}
									task={task}
									now={now}
									onNavigate={() => navigate(i)}
								/>
							)}
						</li>
					);
				})}
			</ol>
			<Rework task={task} />
		</div>
	);
}
