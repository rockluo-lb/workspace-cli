import { Button, Input, Popconfirm } from 'antd';
import { useState } from 'react';
import type { HostCommand, HostView } from '../../../src/contracts/host';
import s from './LeadPanel.module.css';

export default function LeadRequest({
	request,
	disabled,
	act,
}: {
	request: NonNullable<HostView['request']>;
	disabled: boolean;
	act: (action: HostCommand['action']) => Promise<void>;
}) {
	const [answers, setAnswers] = useState(() => (request.type === 'question' ? request.questions.map(() => '') : []));
	const { requestId } = request;
	if (request.type === 'permission')
		return (
			<section className={s.approval}>
				<strong>命令授权 · 仅限本次</strong>
				<p>命令可能在沙箱外执行。授权不会批准业务方案。</p>
				<div>工作目录 {request.cwd}</div>
				<pre style={{ whiteSpace: 'pre-wrap' }}>{request.command}</pre>
				<Button disabled={disabled} onClick={() => act({ type: 'permission', requestId, allow: false })}>
					拒绝
				</Button>{' '}
				<Popconfirm
					title="允许执行上面的完整命令？"
					okText="允许一次"
					cancelText="取消"
					onConfirm={() => act({ type: 'permission', requestId, allow: true })}
				>
					<Button disabled={disabled}>允许一次</Button>
				</Popconfirm>
			</section>
		);
	function answer(index: number, value: string) {
		setAnswers((prev) => prev.map((a, i) => (index === i ? value : a)));
	}
	return (
		<section className={s.approval}>
			<strong>宿主提问 · 回复不代表业务批准</strong>
			{request.questions.map(({ question, options }, i) => (
				<div key={i}>
					<p>{question}</p>
					{options?.map(({ label, description }, j) => (
						<Button key={j} disabled={disabled} title={description} onClick={() => answer(i, label)}>
							{label}
						</Button>
					))}
					<Input.TextArea
						aria-label={question}
						maxLength={600}
						disabled={disabled}
						value={answers[i]}
						onChange={(e) => answer(i, e.target.value)}
					/>
				</div>
			))}
			<Button
				disabled={disabled || answers.some((a) => !a.trim())}
				onClick={() => act({ type: 'answer', requestId, answers })}
			>
				提交答复
			</Button>
		</section>
	);
}
