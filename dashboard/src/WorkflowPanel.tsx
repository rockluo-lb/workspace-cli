import type { Task } from '../../src/contracts/dashboard';
import s from './WorkflowPanel.module.css';
import { stages, workflowProgress } from './workflowProgress';

const labels = {
	sync: '同步中',
	stopped: '已终止',
	decision: '待人工确认',
	blocked: '受阻',
	ready: '可交付',
	running: '执行中',
	waiting: '待推进',
	done: '已完成',
	future: '未开始',
};
function Icon({ state }: { state: keyof typeof labels }) {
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
			{state === 'decision' && <path d="M12 7v5l3 2" />}
			{(state === 'blocked' || state === 'stopped') && <path d="M10 9v6m4-6v6" />}
		</svg>
	);
}
export function WorkflowPanel({ task, syncing }: { task: Task; syncing: boolean }) {
	const { index, state } = workflowProgress(task, syncing);
	return (
		<section className={s.panel} aria-label="工作流进度">
			<div className={s.head}>
				<h2>工作流进度</h2>
				<span>
					{stages[index]} · {labels[state]}
				</span>
			</div>
			<div className={s.canvas}>
				<ol className={s.track}>
					{stages.map((title, i) => {
						const status = i === index ? state : i < index ? 'done' : 'future';
						return (
							<li key={title} data-state={status} aria-current={i === index ? 'step' : undefined}>
								<div className={s.node}>
									<b>
										<Icon state={status} />
										{title}
									</b>
									<small>{labels[status]}</small>
								</div>
							</li>
						);
					})}
				</ol>
			</div>
		</section>
	);
}
