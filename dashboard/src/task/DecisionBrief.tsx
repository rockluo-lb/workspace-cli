import type { Task } from '../../../src/contracts/dashboard';
import { Disclosure } from '../shared/Disclosure';
import s from './Decision.module.css';
import { Lines } from './TaskText';

function SummaryList({ items, empty }: { items: string[]; empty: string }) {
	if (!items.length) return <p className={s.muted}>{empty}</p>;
	return (
		<>
			{items.slice(0, 2).map((text, i) => (
				<p key={i}>{text}</p>
			))}
			{items.length > 2 && (
				<Disclosure title={`另外 ${items.length - 2} 项`}>
					{items.slice(2).map((text, i) => (
						<p key={i}>{text}</p>
					))}
				</Disclosure>
			)}
		</>
	);
}

export function DecisionBrief({ task }: { task: Task }) {
	const { plan, decisionContext: context } = task;
	if (!plan || !context) return null;
	const { baseline, changedSteps, removedSteps, addedFiles, removedFiles, shared } = context;
	const updated = plan.steps.filter((step) => changedSteps.includes(step.id));
	const changes = [
		...updated.map((step) => `第 ${step.id} 步 · ${step.title}`),
		...removedSteps.map((id) => `移除第 ${id} 步`),
	];
	const findings = task.reviews
		.flatMap((review) => review.findings)
		.filter(
			(f) =>
				f.state === 'open' || (f.state !== 'resolved' && f.repairSteps.some((id) => changedSteps.includes(id)))
		);
	const todos = task.todos.filter((t) => !t.completion && !t.historical);
	const gaps = [
		...new Set([
			...findings.map((f) => f.problem),
			...todos.map((t) => `预期「${t.expected}」，实际「${t.observed}」`),
		]),
	];
	const evidence = [
		...findings.flatMap((f) => (f.evidence ?? []).map((e) => e.reference + ' · ' + e.observation)),
		...todos.flatMap((t) => [t.source, t.evidence].filter((text): text is string => !!text)),
	];
	const repairs = plan.steps.filter((step) => !step.sha && (step.origin === 'fix' || step.origin === 'tweak'));
	const suggestions = [
		...new Set([
			...context.recommendations,
			...findings.map((f) => f.suggestedChange),
			...todos.map((t) => t.disposition),
		]),
	];
	return (
		<section className={s.brief} aria-label="决策依据">
			<div className={s.goal}>
				<h3>本次计划</h3>
				<p>{plan.summary}</p>
				{baseline !== 'approved' && repairs.length > 0 && (
					<SummaryList
						items={repairs.map((step) => '待处理 · 第 ' + step.id + ' 步 · ' + step.title)}
						empty=""
					/>
				)}
				{baseline === 'approved' && (
					<>
						<h3>与上次确认相比</h3>
						<SummaryList items={changes} empty="步骤未变化，请核对本次触发原因和方案取舍。" />
						{(addedFiles.length > 0 || removedFiles.length > 0) && (
							<Disclosure title={`范围条目 · 新增 ${addedFiles.length} · 移除 ${removedFiles.length}`}>
								<Lines title="新增" items={addedFiles} />
								<Lines title="移除" items={removedFiles} />
							</Disclosure>
						)}
					</>
				)}
				{baseline === 'unavailable' && <p className={s.muted}>无法核实上次确认的计划，以下仅展示当前记录。</p>}
			</div>
			<div className={s.columns}>
				<div className={s.gaps}>
					<h3>规范与实际偏差</h3>
					<SummaryList items={gaps} empty="暂无可展示的评审问题或待确认偏差。" />
				</div>
				<div className={s.advice}>
					<h3>方案建议</h3>
					<SummaryList items={suggestions} empty="尚未记录具体建议，请核对计划或向原宿主询问。" />
				</div>
			</div>
			{evidence.length > 0 && (
				<Disclosure title="查看偏差依据">
					<Lines title="评审与待办证据" items={[...new Set(evidence)]} />
				</Disclosure>
			)}
			{!!shared.length && (
				<Disclosure title={`共享影响 · ${shared.length} 项`}>
					{shared.map((item, i) => (
						<div key={i}>
							<strong>{item.interface}</strong>
							<p>{item.compatibility}</p>
							<Lines title="受影响的调用方" items={item.affectedCallers} />
						</div>
					))}
				</Disclosure>
			)}
		</section>
	);
}
