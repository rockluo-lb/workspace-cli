import { Steps } from 'antd';
import type { Task } from '../../../src/contracts/dashboard';
import { devLabel, devOwner } from '../../../src/contracts/dev';
import { Disclosure } from '../shared/Disclosure';
import s from '../shared/style.module.css';
import { label } from '../shared/taskLabels';
import { Lines, PlanSummary, SafeText } from './TaskText';
export function Plan({ task }: { task: Task }) {
	const { plan } = task;
	return (
		<div className={s.grid}>
			<div>
				<h2>需求与范围</h2>
				{plan && <PlanSummary text={plan.summary} />}
				<Disclosure title="查看需求说明">
					<SafeText text={task.description || task.title} />
				</Disclosure>
				{!!task.criteria.length && (
					<Disclosure title={`验收条件 · ${task.criteria.length} 项`}>
						<Lines title="验收条件" items={task.criteria} />
					</Disclosure>
				)}
				{plan?.spec && (
					<Disclosure title="需求规格">
						<SafeText text={plan.spec} />
					</Disclosure>
				)}
				{!!plan?.risks.length && (
					<Disclosure title={`风险提示 · ${plan.risks.length} 项`}>
						<Lines title="风险" items={plan.risks} />
					</Disclosure>
				)}
				{!!plan?.choices.length && (
					<Disclosure title={`方案取舍 · ${plan.choices.length} 项`}>
						<Lines title="方案取舍" items={plan.choices} />
					</Disclosure>
				)}
			</div>
			<div>
				<h2>执行计划</h2>
				{plan ? (
					<Steps
						orientation="vertical"
						items={plan.steps.map((step) => ({
							title: step.id + ' · ' + step.title + ' · ' + devLabel(devOwner(step)),
							status:
								step.status === 'committed'
									? 'finish'
									: step.status === 'failed'
										? 'error'
										: step.id === task.currentStep
											? 'process'
											: 'wait',
							content: (
								<Disclosure title={`${label(step.status)} · 查看详情`}>
									<p>{step.description}</p>
									<Lines title="涉及文件" items={step.expectedFiles} />
								</Disclosure>
							),
						}))}
					/>
				) : (
					<p>暂无计划</p>
				)}
			</div>
		</div>
	);
}
