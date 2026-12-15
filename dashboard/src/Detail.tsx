import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Drawer, Spin, Steps, Tabs, Tag, Timeline } from 'antd';
import { useState } from 'react';
import Markdown from 'react-markdown';
import { Link, useParams, useSearchParams } from 'react-router';
import type { Overview, Task } from '../../src/contracts/dashboard';
import { artifactUrl, detail, report } from './api';
import s from './style.module.css';

function SafeText({ text }: { text: string }) {
	return (
		<Markdown skipHtml disallowedElements={['img', 'a']} unwrapDisallowed>
			{text}
		</Markdown>
	);
}
function Lines({ title, items }: { title: string; items: string[] }) {
	return items.length ? (
		<>
			<h3>{title}</h3>
			<ul>
				{items.map((item, i) => (
					<li key={i}>{item}</li>
				))}
			</ul>
		</>
	) : null;
}
function Preview({ task }: { task: Task }) {
	const [id, setId] = useState('');
	const [failed, setFailed] = useState(false);
	const file = task.artifacts.find((a) => a.id === id);
	const isImage = file?.type.startsWith('image/');
	const q = useQuery({
		queryKey: ['report', task.jiraKey, task.runId, id],
		queryFn: () => report(task.jiraKey, id),
		enabled: !!file && !isImage,
		refetchInterval: false,
	});
	return (
		<>
			<h3>留存文件</h3>
			<p>仅供查阅，历史报告不代表当前验收结果。缺失或超出限制的文件无法预览。</p>
			{task.artifacts.length
				? task.artifacts.map((a) => (
						<div key={a.id}>
							<Button
								type="link"
								style={{ whiteSpace: 'normal', height: 'auto', maxWidth: '100%' }}
								onClick={() => {
									setFailed(false);
									setId(a.id);
								}}
							>
								{a.name}
							</Button>
						</div>
					))
				: '暂无可预览的证据'}
			<Drawer open={!!id} onClose={() => setId('')} title={file?.name ?? '证据不可用'} size="large">
				{!file || failed || q.isError ? (
					<Alert type="warning" title="文件缺失或暂不可读" />
				) : isImage ? (
					<img
						style={{ maxWidth: '100%' }}
						alt={file.name}
						src={artifactUrl(task.jiraKey, id)}
						onError={() => setFailed(true)}
					/>
				) : q.isPending ? (
					<Spin />
				) : (
					<SafeText text={q.data} />
				)}
			</Drawer>
		</>
	);
}
function Acceptance({ task }: { task: Task }) {
	return (
		<>
			{!task.acceptance ? (
				<p>未启用逐项验收</p>
			) : (
				<h2>
					通过 {task.acceptance.passed} / {task.acceptance.total}
				</h2>
			)}
			{task.matrix.map((item) => (
				<article key={item.id}>
					<b>
						{item.id} · {item.text}
					</b>
					<p>
						实现步骤 {item.stepIds.join('、') || '未关联'} {item.verificationMethods?.join(' / ')}
					</p>
					{(['review', 'verification'] as const).map((stage) => {
						const value = item[stage];
						return (
							<div key={stage}>
								{stage === 'review' ? '分支评审' : '最终验证'}
								<Tag
									color={
										!value
											? 'default'
											: ['passed', 'covered'].includes(value.status)
												? 'green'
												: 'orange'
									}
								>
									{value?.status ?? '暂无有效回执'}
								</Tag>
								{value?.reason}
								<ul>
									{value?.evidence?.map((e, i) => (
										<li key={i}>
											{e.kind && <Tag>{e.kind}</Tag>}
											{e.observation} · {e.reference}
										</li>
									))}
								</ul>
							</div>
						);
					})}
				</article>
			))}
			<Preview task={task} />
			<Lines title="人工 Code Review 建议（可跳过）" items={task.guidance} />
		</>
	);
}
function Activity({ task }: { task: Task }) {
	return (
		<div className={s.grid}>
			<div>
				<h2>派发与评审记录</h2>
				<Lines title="最近评分" items={task.scores} />
				{!task.attempts.length && <p>暂无派发记录</p>}
				{task.attempts.map((a) => (
					<article key={a.id}>
						<b>{a.role}</b>
						<Tag>{a.verdict ? '收到结果 · ' + a.verdict : a.stoppedAt ? '已停止' : '已派发'}</Tag>
						{a.current === false && <Tag>历史回执</Tag>}
						<p>{a.id}</p>
						<Lines title="问题和建议" items={a.notes} />
					</article>
				))}
			</div>
			<div>
				<h2>时间线</h2>
				<Timeline
					items={task.timeline.map((e) => ({
						content: (
							<>
								{e.label}
								<br />
								<time>{new Date(e.at).toLocaleString()}</time>
							</>
						),
					}))}
				/>
			</div>
		</div>
	);
}
export default function Detail({ data }: { data: Overview }) {
	const { key = '' } = useParams();
	const [params, setParams] = useSearchParams();
	const summary = data.tasks.find((t) => t.jiraKey === key);
	const q = useQuery({
		queryKey: [data.workspace, key, summary?.runId, summary?.revision],
		queryFn: () => detail(key),
	});
	const task = q.data;
	if (!task || q.isError)
		return (
			<>
				<Link to="/">← 返回概览</Link>
				{q.isPending ? <Spin /> : <Alert type="warning" title={q.error?.message ?? '正在同步'} />}
			</>
		);
	const { plan, pendingDecision: d } = task;
	const decision = d ? (
		<>
			<h2>{d.stage === 'architecture' ? '架构决策' : '需求决策'}</h2>
			<Lines title={d.digest ? '触发原因' : '待澄清问题'} items={d.reasons} />
			{d.digest && plan && (
				<>
					<p>{plan.summary}</p>
					<Lines title="方案取舍" items={plan.choices} />
					<Lines title="影响范围" items={plan.scope} />
					<Lines title="风险" items={plan.risks} />
					<code>{d.digest}</code>
				</>
			)}
			<Alert type="info" title={d.instruction} />
		</>
	) : (
		<p>暂无待决策事项</p>
	);
	return (
		<>
			<Link to="/">← 返回概览</Link>
			<h1>
				{key} {task.title}
			</h1>
			<p>
				<Tag color="blue">{task.displayStatus}</Tag>
				{task.status} · {task.mode} {task.profile} · {task.branch} {task.role && '已派发 ' + task.role}
			</p>
			<p>
				运行 ID {task.runId ?? '不可用'} · 已提交 {task.steps.committed}/{task.steps.total} 步
			</p>
			{task.warnings.map((w) => (
				<Alert key={w} type="warning" title={w} />
			))}
			{task.blocker && <Alert type="error" title={task.blocker} />}
			<p>
				下一步 <code>{task.nextAction}</code>
			</p>
			<section>
				<Tabs
					activeKey={params.get('view') ?? 'plan'}
					onChange={(view) => setParams({ view })}
					items={[
						{
							key: 'plan',
							label: '需求与计划',
							children: (
								<div className={s.grid}>
									<div>
										<h2>需求</h2>
										<SafeText text={task.description || task.title} />
										<Lines title="验收条件" items={task.criteria} />
										{plan && (
											<>
												<SafeText text={plan.spec} />
												<Lines title="风险" items={plan.risks} />
												<Lines title="方案取舍" items={plan.choices} />
											</>
										)}
									</div>
									<div>
										<h2>执行计划</h2>
										{plan ? (
											<>
												<p>{plan.summary}</p>
												<Steps
													orientation="vertical"
													items={plan.steps.map((step) => ({
														title: step.id + ' · ' + step.title,
														status:
															step.status === 'committed'
																? 'finish'
																: step.status === 'failed'
																	? 'error'
																	: step.id === task.currentStep
																		? 'process'
																		: 'wait',
														content: (
															<>
																{step.status} · {step.description}
																<p>{step.expectedFiles.join('、')}</p>
															</>
														),
													}))}
												/>
											</>
										) : (
											<p>暂无计划</p>
										)}
									</div>
								</div>
							),
						},
						{ key: 'activity', label: '派发与评审', children: <Activity task={task} /> },
						{ key: 'decision', label: '人工决策', children: decision },
						{
							key: 'acceptance',
							label: '验收与交付',
							children: <Acceptance key={task.runId} task={task} />,
						},
					]}
				/>
			</section>
		</>
	);
}
