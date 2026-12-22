import type { Task } from '../../../src/contracts/dashboard';
import s from './TodoList.module.css';

export function TodoDock({
	pending,
	open,
	compact,
	onOpenChange,
	onCompactChange,
}: {
	pending: Task['todos'];
	open: boolean;
	compact: boolean;
	onCompactChange: (compact: boolean) => void;
	onOpenChange: (open: boolean) => void;
}) {
	const gaps = pending.filter((i) => i.kind === 'design-gap');
	const deviations = pending.filter((i) => i.kind === 'implementation');
	const doneAll = pending.length === 0;
	return (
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
	);
}
