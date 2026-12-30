import { useRef, useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import { Repairs } from './Repairs';
import s from './WorkflowPanel.module.css';
import { WorkflowSummary } from './WorkflowSummary';
import { WorkflowTrack } from './WorkflowTrack';
import { roles, stages, workflowProgress } from './workflowProgress';

export function WorkflowPanel({
	now,
	onTodos,
	task,
	syncing,
	onNavigate,
}: {
	task: Task;
	now: number;
	syncing: boolean;
	onNavigate: (view: string) => void;
	onTodos: (token: string) => void;
}) {
	const [collapsed, setCollapsed] = useState(false);
	const [full, setFull] = useState(false);
	const modalRef = useRef<HTMLDialogElement>(null);
	function navigate(i: number) {
		modalRef.current?.close();
		onNavigate(i === index && decision ? 'decision' : i < 2 ? 'plan' : i < 5 ? 'activity' : 'acceptance');
	}

	const progress = workflowProgress(task, syncing, now);
	const { index, state, active, decision, labels } = progress;
	const [selection, setSelection] = useState<{ dispatch?: string; stage: number | null }>();
	const dispatch = active?.id ?? task.attempts[0]?.id;
	const expanded = selection && selection.dispatch === dispatch ? selection.stage : active && roles.get(active.role);
	const panel = (
		<section className={s.panel} aria-label="工作流进度">
			<div className={s.head}>
				<h2>工作流进度</h2>
				<span>
					{stages[index]} · {labels[state]}
				</span>
				<div className={s.controls}>
					{!full && (
						<button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
							{collapsed ? '展开' : '收起'}
						</button>
					)}
					<button
						type="button"
						onClick={() => {
							if (full) modalRef.current?.close();
							else {
								setFull(true);
								modalRef.current?.showModal();
							}
						}}
					>
						{full ? '退出全屏' : '全屏'}
					</button>
				</div>
			</div>
			{(!collapsed || full) && (
				<>
					<WorkflowTrack
						task={task}
						progress={progress}
						now={now}
						expanded={expanded}
						onExpand={(stage) => setSelection({ dispatch, stage })}
						navigate={navigate}
					/>
					<WorkflowSummary task={task} progress={progress} />
					<Repairs
						task={task}
						syncing={syncing}
						onTodos={(token) => {
							modalRef.current?.close();
							onTodos(token);
						}}
					/>
				</>
			)}
		</section>
	);
	return (
		<>
			{!full && panel}
			<dialog aria-label="工作流进度全屏" ref={modalRef} onClose={() => setFull(false)} className={s.modal}>
				{full && panel}
			</dialog>
		</>
	);
}
