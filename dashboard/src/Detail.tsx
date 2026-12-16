import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Drawer, Input, message, Spin, Steps, Tabs, Tag, Timeline } from 'antd';
import { useState } from 'react';
import Markdown from 'react-markdown';
import { Link, useParams, useSearchParams } from 'react-router';
import type { DecisionAction, Overview, Task } from '../../src/contracts/dashboard';
import { artifactUrl, client, detail, report, submitDecision } from './api';
import { Feedback } from './Feedback';
import s from './style.module.css';
import { WorkspaceMatches } from './WorkspaceMatches';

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
	const [params] = useSearchParams();
	const workspace = params.get('workspace');
	const [id, setId] = useState('');
	const [failed, setFailed] = useState(false);
	const file = task.artifacts.find((a) => a.id === id);
	const isImage = file?.type.startsWith('image/');
	const q = useQuery({
		queryKey: ['report', workspace, task.jiraKey, task.runId, id],
		queryFn: () => report(task.jiraKey, id, workspace),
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
						src={artifactUrl(task.jiraKey, id, workspace)}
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
function Acceptance({ task, notify }: { task: Task; notify: (text: string, ok: boolean) => void }) {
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
					<Feedback key={task.revision} task={task} item={item} notify={notify} />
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
export default function Detail({ data }: { data: Overview }) {
	const { key = '' } = useParams();
	const [notice, holder] = message.useMessage();
	const [params, setParams] = useSearchParams();
	const workspace = params.get('workspace');
	const summary = data.tasks.find((t) => t.jiraKey === key && t.workspace === (workspace || data.workspace));
	const q = useQuery({
		queryKey: [workspace || data.workspace, key, summary?.runId, summary?.revision],
		queryFn: () => detail(key, workspace),
	});
	const task = q.data;
	if (!task || q.isError)
		return (
			<>
				<Link to="/">← 返回概览</Link>
				{!workspace && q.isError && <WorkspaceMatches taskKey={key} current={data.workspace} />}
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
			{task.availableActions.length > 0 && (
				<DecisionForm
					key={task.revision}
					task={task}
					notify={(text, ok) => void notice.open({ type: ok ? 'success' : 'error', content: text })}
				/>
			)}
		</>
	) : (
		<p>暂无待决策事项</p>
	);
	return (
		<>
			{holder}
			<Link to="/">← 返回概览</Link>
			{workspace && (
				<Alert
					type="info"
					title={`跨项目只读查看 · ${summary?.project ?? ''} ${workspace}`}
					description={`审批请在终端运行 vibe dashboard ${key} --workspace ${workspace} --allow-approvals。严格模式须由宿主签名。`}
				/>
			)}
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
					onChange={(view) => setParams(workspace ? { view, workspace } : { view })}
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
							children: (
								<Acceptance
									key={task.runId}
									task={task}
									notify={(text, ok) =>
										void notice.open({ type: ok ? 'success' : 'error', content: text })
									}
								/>
							),
						},
					]}
				/>
			</section>
		</>
	);
}
