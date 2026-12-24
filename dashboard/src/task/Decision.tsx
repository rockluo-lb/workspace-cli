import { Alert, Button, Input, Tag } from 'antd';
import { useState } from 'react';
import type { DecisionAction, Task } from '../../../src/contracts/dashboard';
import { client } from '../api/client';
import { submitDecision } from '../api/tasks';
import { Disclosure } from '../shared/Disclosure';
import { decisionTitle, label } from '../shared/taskLabels';
import { Lines, PlanSummary } from './TaskText';
function DecisionForm({ task, notify }: { task: Task; notify: (text: string, success: boolean) => void }) {
	const [reason, setReason] = useState('');
	const [busy, setBusy] = useState<DecisionAction>();
	async function handle(action: DecisionAction) {
		setBusy(action);
		try {
			await submitDecision(task, action, reason.trim());
			await client.invalidateQueries();
			notify(
				action === 'approve' ? '已记录人工确认，后续评审仍按原流程执行。' : '已记录修改意见，等待修订方案。',
				true
			);
		} catch (error) {
			await client.invalidateQueries();
			notify(error instanceof Error ? error.message : '提交失败，请刷新。', false);
		} finally {
			setBusy(undefined);
		}
	}
	return (
		<div>
			<h3>确认理由或修改意见</h3>
			<Input
				aria-label="确认理由或修改意见"
				value={reason}
				onChange={(e) => setReason(e.target.value)}
				placeholder="请说明判断依据或需要修改的内容"
				maxLength={500}
				showCount
				disabled={!!busy}
			/>
			<p>
				{task.availableActions.map((action) => (
					<Button
						key={action}
						style={{ marginRight: 10 }}
						type={action === 'approve' ? 'primary' : 'default'}
						loading={busy === action}
						disabled={!reason.trim() || !!busy}
						onClick={() => void handle(action)}
					>
						{action === 'approve' ? '提交确认' : '要求调整'}
					</Button>
				))}
			</p>
			{busy && (
				<Alert type="info" title="请在启动工作台的终端核对请求并输入确认短语，按回车可取消。90 秒内有效。" />
			)}
		</div>
	);
}
export function Decision({ task, notify }: { task: Task; notify: (text: string, ok: boolean) => void }) {
	const { plan, pendingDecision: d } = task;
	const reasons = d?.reasons ?? [];
	const highlights = [...new Set(reasons.filter((reason) => label(reason) !== reason).map(label))];
	return d ? (
		<>
			<h2>{decisionTitle(d)}</h2>
			{d.digest && plan && <PlanSummary text={plan.summary} />}
			{highlights.map((reason) => (
				<Tag key={reason} color="gold">
					{reason}
				</Tag>
			))}
			{reasons.length > highlights.length && (
				<Disclosure title={`${d.digest ? '查看触发原因' : '查看待澄清问题'} · ${reasons.length} 项`}>
					<Lines title={d.digest ? '触发原因' : '待澄清问题'} items={reasons.map(label)} />
				</Disclosure>
			)}
			{d.digest && plan && (
				<>
					{!!plan.risks.length && (
						<Disclosure title={`风险提示 · ${plan.risks.length} 项`}>
							<Lines title="风险" items={plan.risks} />
						</Disclosure>
					)}
					<Disclosure title={`查看方案详情 · ${plan.steps.length} 步 · 影响范围 ${plan.scope.length} 项`}>
						<Lines title="执行计划" items={plan.steps.map((step) => step.title)} />
						<Lines title="方案取舍" items={plan.choices} />
						<Lines title="影响范围" items={plan.scope} />
						<h3>决策摘要校验值</h3>
						<code>{d.digest}</code>
					</Disclosure>
				</>
			)}
			<Alert type="info" title={task.hosted ? '当前任务由 Lead 托管，请在原会话中答复或确认。' : d.instruction} />
			{task.availableActions.length > 0 && <DecisionForm key={task.revision} task={task} notify={notify} />}
		</>
	) : (
		<p>暂无待决策事项</p>
	);
}
