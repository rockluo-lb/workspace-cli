import { Alert, Button, Checkbox, Input, Modal, Tag } from 'antd';
import { useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import { client } from '../../api/client';
import { submitAcceptance, type Criterion } from '../../api/tasks';

const stages = { open: '待处理', coding: '待修复', review: '待分支评审', verify: '待重新验证', passed: '重新验证通过' };
type Props = { task: Task; item: Criterion; notify: (text: string, ok: boolean) => void };

export function Feedback({ task, item, notify }: Props) {
	const [draft, setDraft] = useState<string>();
	const [reason, setReason] = useState('');
	const [indexes, setIndexes] = useState<number[]>([]);
	const [failed, setFailed] = useState(false);
	const recordedFailure = (item.verification ?? item.review)?.status === 'failed';
	const [busy, setBusy] = useState(false);
	const target = item.feedback.find((f) => f.id === draft);
	const reset = () => {
		setFailed(false);
		setDraft(undefined);
		setReason('');
		setIndexes([]);
	};
	async function submit() {
		if (busy || !draft) return;
		setBusy(true);
		try {
			await submitAcceptance(
				task,
				item,
				target
					? { feedbackId: target.id, failed: failed || recordedFailure, fileIndexes: indexes }
					: { reason: reason.trim() }
			);
			await client.invalidateQueries();
			reset();
			notify(target ? '已登记修复，交付前统一评审和验证。' : '反馈已记录，可单独发起修复。', true);
		} catch (error) {
			await client.invalidateQueries();
			notify(error instanceof Error ? error.message : '请刷新后核对任务状态。', false);
		} finally {
			setBusy(false);
		}
	}
	if (!item.canFeedback && !item.feedback.length) return null;
	return (
		<div>
			{item.feedback.map((f) => (
				<div key={f.id}>
					<Tag color={f.state === 'passed' ? 'green' : 'gold'}>{stages[f.state]}</Tag>
					{f.fixId && <b>{f.fixId} · </b>}
					{f.stepId && <b>Step {f.stepId} · </b>}
					{f.reason}
					<div>
						<small>
							{f.author} · {new Date(f.at).toLocaleString()} · 来源回执 {f.attemptId}
						</small>
						{f.canFix && (
							<Button type="link" onClick={() => setDraft(f.id)}>
								追加 Fix
							</Button>
						)}
					</div>
				</div>
			))}
			{item.canFeedback && (
				<Button size="small" style={{ marginTop: 10 }} onClick={() => setDraft('new')}>
					提交验收反馈
				</Button>
			)}
			{item.canFeedback && !item.repairFiles.length && <p>此项没有可选的明确文件范围，请由 Lead 在终端核对。</p>}
			<Modal
				title={(target ? '追加 Fix · ' : '验收反馈 · ') + item.id}
				open={!!draft}
				onCancel={reset}
				onOk={() => void submit()}
				okText={target ? '请求追加 Fix' : '提交反馈'}
				cancelText="取消"
				okButtonProps={{ disabled: target ? !indexes.length : !reason.trim(), loading: busy }}
				cancelButtonProps={{ disabled: busy }}
				closable={!busy}
				keyboard={!busy}
				mask={{ closable: !busy }}
			>
				<p>{item.text}</p>
				{target ? (
					<>
						<p>{target.reason}</p>
						<Checkbox
							checked={failed || recordedFailure}
							disabled={busy || recordedFailure}
							onChange={(e) => setFailed(e.target.checked)}
						>
							已确认此验收项不通过
						</Checkbox>
						<p>
							{failed || recordedFailure ? '将进入标准修复流程。' : '样式和小问题将走轻量修复。'}
							请选择本次修复涉及的文件。
						</p>
						<Checkbox.Group<number>
							value={indexes}
							onChange={setIndexes}
							disabled={busy}
							style={{ display: 'grid', gap: 6, maxHeight: 230, overflow: 'auto' }}
							options={item.repairFiles.map((label, value) => ({ label, value }))}
						/>
					</>
				) : (
					<>
						<p>记录反馈后由 Lead 决定是否追加修复步骤。反馈本身不会更改验收结论。</p>
						<Input
							value={reason}
							aria-label="验收反馈内容"
							placeholder="描述实际观察、预期行为或复现条件"
							maxLength={500}
							showCount
							disabled={busy}
							onChange={(e) => setReason(e.target.value)}
						/>
					</>
				)}
				<Alert
					style={{ marginTop: 16 }}
					type="info"
					title={
						busy
							? '请在启动面板的终端核对并输入确认短语，90 秒内有效。按回车取消。'
							: '提交后需在启动工作台的终端确认。'
					}
				/>
			</Modal>
		</div>
	);
}
