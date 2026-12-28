import { Alert, Button, Input, Radio, Tag } from 'antd';
import { useState } from 'react';
import type { DecisionAction, Task } from '../../../src/contracts/dashboard';
import { client } from '../api/client';
import { submitDecision } from '../api/tasks';
import { Disclosure } from '../shared/Disclosure';
import { decisionTitle, label } from '../shared/taskLabels';
import styles from './Decision.module.css';
import { Lines, PlanSummary } from './TaskText';
type DecisionProps = { task: Task; syncing: boolean; notify: (text: string, success: boolean) => void };
function DecisionForm({ task, notify, syncing }: DecisionProps) {
	const [choice, setChoice] = useState<DecisionAction | 'custom'>();
	const [custom, setCustom] = useState('');
	const [busy, setBusy] = useState(false);
	const question = task.pendingDecision?.question;
	if (!question) return null;
	const [approve, adjust] = question.options;
	const canAdjust = task.availableActions.includes('request-changes');
	const action = choice === 'custom' ? 'request-changes' : choice;
	const reason = choice === 'custom' ? custom.trim() : choice === 'approve' ? approve : adjust;
	const enabled = !!action && task.availableActions.includes(action) && !!reason && !syncing && !busy;
	async function handle() {
		if (!action || !enabled) return;
		setBusy(true);
		try {
			await submitDecision(task, action, reason);
			await client.invalidateQueries();
			notify(
				action === 'approve' ? '已记录人工确认，等待中的宿主可继续执行。' : '已记录调整请求，等待宿主处理。',
				true
			);
		} catch (error) {
			await client.invalidateQueries();
			notify(error instanceof Error ? error.message : '提交失败，请刷新。', false);
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className={styles.form}>
			<Radio.Group
				aria-label={question.title}
				className={styles.options}
				value={choice}
				onChange={(event) => setChoice(event.target.value)}
				disabled={busy}
			>
				{task.availableActions.includes('approve') && (
					<Radio value="approve">
						{approve}
						<small>确认当前方案，允许宿主继续执行。</small>
					</Radio>
				)}
				{canAdjust && (
					<Radio value="request-changes">
						{adjust}
						<small>暂不批准，请宿主先与你确认调整方向。</small>
					</Radio>
				)}
				{canAdjust && (
					<Radio value="custom">
						自定义回复<small>作为修改意见发送给宿主，不会批准当前方案。</small>
					</Radio>
				)}
			</Radio.Group>
			{choice === 'custom' && (
				<Input
					aria-label="自定义回复"
					placeholder="请写明要调整的内容或需要澄清的问题"
					maxLength={500}
					showCount
					disabled={busy}
					value={custom}
					onChange={(e) => setCustom(e.target.value)}
				/>
			)}
			<div className={styles.footer}>
				<Button type="primary" disabled={!enabled} loading={busy} onClick={() => void handle()}>
					提交决定
				</Button>
				<span>{canAdjust ? '暂不决定可保留待确认状态。' : '当前阶段如需调整，请在原宿主会话说明。'}</span>
			</div>
		</div>
	);
}
export function Decision({ task, notify, syncing }: DecisionProps) {
	const { plan, pendingDecision: d, latestDecision: last } = task;
	const receipt = last && (
		<Alert
			type={d?.action === 'revise' ? 'warning' : 'success'}
			showIcon
			title={last.label + ' · ' + last.source + ' · ' + new Date(last.at).toLocaleString()}
			description={last.reason}
		/>
	);
	if (!d)
		return (
			<>
				{receipt}
				<p>暂无待决策事项</p>
			</>
		);
	if (d.action === 'revise')
		return (
			<>
				{receipt}
				<p>{d.instruction}</p>
			</>
		);
	const reasons = [...new Set(d.reasons.map(label))];
	const highlights = [...new Set(d.reasons.filter((reason) => label(reason) !== reason).map(label))];
	return (
		<>
			<h2>
				{d.question?.title ?? decisionTitle(d)} {d.approvalId && <Tag color="gold">{d.approvalId}</Tag>}
			</h2>
			{d.digest && plan && <PlanSummary text={plan.summary} />}
			{highlights.map((reason) => (
				<Tag key={reason} color="gold">
					{reason}
				</Tag>
			))}
			{reasons.length > highlights.length && (
				<Disclosure title={`${d.digest ? '查看触发原因' : '查看待澄清问题'} · ${reasons.length} 项`}>
					<Lines title={d.digest ? '触发原因' : '待澄清问题'} items={reasons} />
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
			{!task.availableActions.length && <Alert type="info" title={d.instruction} />}
			{task.availableActions.length > 0 && (
				<DecisionForm syncing={syncing} key={task.runId + ':' + d.digest} task={task} notify={notify} />
			)}
			{last && <Disclosure title="上次决策">{receipt}</Disclosure>}
		</>
	);
}
