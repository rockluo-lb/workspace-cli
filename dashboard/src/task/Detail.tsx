import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Drawer, Image, Input, message, Spin, Steps, Tabs, Tag, Timeline } from 'antd';
import { Fragment, useState } from 'react';
import Markdown from 'react-markdown';
import { Link, useParams, useSearchParams } from 'react-router';
import type { DecisionAction, Overview, Task } from '../../../src/contracts/dashboard';
import { devLabel, devOwner } from '../../../src/contracts/dev';
import { client } from '../api/client';
import { artifactUrl, detail, report, submitDecision } from '../api/tasks';
import { Disclosure } from '../shared/Disclosure';
import s from '../shared/style.module.css';
import { decisionTitle, eventLabel, label, statusLabels } from '../shared/taskLabels';
import { Feedback } from './acceptance/Feedback';
import { TodoList } from './TodoList';
import { WorkflowPanel } from './workflow/WorkflowPanel';
import { WorkspaceMatches } from './WorkspaceMatches';

function HostTools({ items, hosts }: { items: Task['hostUsage']; hosts?: string[] }) {
	const total = items.reduce((sum, item) => sum + item.count, 0);
	const labels = { skill: '技能', mcp: 'MCP', tool: '其他工具' } as const;
	return (
		<Disclosure title={'宿主工具调用 · ' + (total ? total + ' 次' : '暂无记录')}>
			{!!hosts?.length && <p>已参与宿主 · {hosts.join('、')}</p>}
			{!total && <p>尚未收到宿主调用记录。已配置的工具不计入调用次数。</p>}
			{(['skill', 'mcp', 'tool'] as const).map((kind) => {
				const entries = items
					.filter((item) => item.kind === kind)
					.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
				if (!entries.length) return null;
				return (
					<div key={kind}>
						<strong>
							{labels[kind]} · {entries.reduce((sum, i) => sum + i.count, 0)} 次
						</strong>
						{entries.map((item) => (
							<p key={item.source + ':' + item.name} style={{ overflowWrap: 'anywhere' }}>
								<Tag>{item.source === 'claude' ? 'Claude 会话' : '宿主上报'}</Tag>
								{item.name} × {item.count}
							</p>
						))}
					</div>
				);
			})}
			<small>仅统计已记录的主会话调用，不代表执行成功。</small>
		</Disclosure>
	);
}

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
function PlanSummary({ text }: { text: string }) {
	if (!text) return null;
	if (text.length <= 120 && !text.includes('\n')) return <p>{text}</p>;
	return (
		<Disclosure title="查看计划摘要">
			<SafeText text={text} />
		</Disclosure>
	);
}
function screenshotInfo(name: string, key: string) {
	const filename = name.split('/').at(-1) ?? '';
	const match = /^(.+)-(mock|live)-[a-f0-9]{64}\.(png|jpg|webp)$/.exec(filename);
	if (!match || !filename.startsWith(key + '-')) return;
	return { title: match[1]!.slice(key.length + 1), mock: match[2] === 'mock' };
}

function screenshotName(attempt: string | undefined, reference: string) {
	return 'attempts/' + attempt + '/' + reference;
}
function currentScreenshots(task: Task) {
	const images = new Map<
		string,
		{ id: string; title: string; mock: boolean; criteria: Set<string>; observations: Set<string> }
	>();
	const artifacts = new Map(task.artifacts.map((file) => [file.name, file]));
	for (const item of task.matrix) {
		for (const evidence of item.verification?.evidence ?? []) {
			if (!item.attemptId || !evidence.reference.startsWith('screenshots/')) continue;
			const file = artifacts.get(screenshotName(item.attemptId, evidence.reference));
			if (!file?.type.startsWith('image/')) continue;
			const info = screenshotInfo(file.name, task.jiraKey);
			if (!info) continue;
			const image = images.get(file.id) ?? {
				id: file.id,
				...info,
				criteria: new Set<string>(),
				observations: new Set<string>(),
			};
			image.criteria.add(item.id);
			image.observations.add(evidence.observation);
			images.set(file.id, image);
		}
	}
	return images;
}

type Shot = {
	id: string;
	title: string;
	mock?: boolean;
	criteria?: Set<string>;
	observations?: Set<string>;
};

function ShotCaption({ shot }: { shot: Shot }) {
	return (
		<>
			<strong>
				{shot.mock !== undefined && (
					<Tag color={shot.mock ? 'orange' : 'blue'}>{shot.mock ? '模拟数据' : '实页截图'}</Tag>
				)}
				{shot.title}
			</strong>
			{shot.observations && <span>{[...shot.observations].join(' · ')}</span>}
			{shot.criteria && <small>{[...shot.criteria].join(' · ')}</small>}
		</>
	);
}

function Preview({
	task,
	shots,
	id,
	onSelect,
}: {
	task: Task;
	shots: ReturnType<typeof currentScreenshots>;
	id: string;
	onSelect: (id: string) => void;
}) {
	const [params] = useSearchParams();
	const workspace = params.get('workspace');
	const file = task.artifacts.find((a) => a.id === id);
	const [failedId, setFailedId] = useState('');
	const isImage = file?.type.startsWith('image/');
	const q = useQuery({
		queryKey: ['report', workspace, task.jiraKey, task.runId, id],
		queryFn: () => report(task.jiraKey, id, workspace),
		enabled: !!file && !isImage,
		refetchInterval: false,
	});
	if (isImage) {
		const retained = !shots.has(id);
		const group: Shot[] = retained
			? task.artifacts
					.filter((a) => a.type.startsWith('image/') && !shots.has(a.id))
					.map((a) => ({ id: a.id, title: a.name, ...screenshotInfo(a.name, task.jiraKey) }))
			: [...shots.values()];
		return (
			<Image.PreviewGroup
				items={group.map((shot) => ({ src: artifactUrl(task.jiraKey, shot.id, workspace), alt: shot.title }))}
				preview={{
					open: true,
					current: group.findIndex((shot) => shot.id === id),
					onChange: (index) => {
						setFailedId('');
						onSelect(group[index]!.id);
					},
					onOpenChange: (open) => {
						if (!open) {
							setFailedId('');
							onSelect('');
						}
					},
					imageRender: (image, { current }) => (
						<div style={{ display: 'contents' }} onErrorCapture={() => setFailedId(id)}>
							{failedId === id ? <Alert type="warning" title="文件缺失或暂不可读" /> : image}
							<div key={current} className={s.shotCaption} aria-live="polite">
								{retained && <small>留存图片 · 不代表当前验收结果</small>}
								<ShotCaption shot={group[current]!} />
							</div>
						</div>
					),
				}}
			/>
		);
	}
	return (
		<Drawer open={!!id} onClose={() => onSelect('')} title={file?.name ?? '证据不可用'} size="large">
			{!file || q.isError ? (
				<Alert type="warning" title="文件缺失或暂不可读" />
			) : q.isPending ? (
				<Spin />
			) : (
				<SafeText text={q.data} />
			)}
		</Drawer>
	);
}
function ScreenshotGallery({
	task,
	shots,
	onSelect,
}: {
	task: Task;
	shots: ReturnType<typeof currentScreenshots>;
	onSelect: (id: string) => void;
}) {
	const [params] = useSearchParams();
	return (
		shots.size > 0 && (
			<Disclosure title={'验证截图 · ' + shots.size + ' 张'}>
				<div className={s.screenshots}>
					{[...shots.values()].map((shot) => (
						<button
							key={shot.id}
							type="button"
							onClick={() => onSelect(shot.id)}
							aria-label={'放大查看' + shot.title}
						>
							<Image
								preview={false}
								width="100%"
								loading="lazy"
								alt={shot.title}
								src={artifactUrl(task.jiraKey, shot.id, params.get('workspace'))}
							/>
							<ShotCaption shot={shot} />
						</button>
					))}
				</div>
			</Disclosure>
		)
	);
}
function Acceptance({ task, notify }: { task: Task; notify: (text: string, ok: boolean) => void }) {
	const [selected, setSelected] = useState('');
	const shots = currentScreenshots(task);
	function showScreenshot(attempt: string | undefined, reference: string) {
		const name = screenshotName(attempt, reference);
		setSelected(task.artifacts.find((a) => a.name === name)?.id ?? 'missing');
	}
	const others = task.artifacts.filter((a) => !shots.has(a.id));
	const awaiting = task.matrix.filter((item) => !item.verification).length;
	const rows = task.matrix.map((item, index) => (
		<article key={item.id}>
			<b>
				AC{index + 1} · {item.text}
			</b>
			<div className={s.milestones}>
				{(['review', 'verification'] as const).map((stage) => {
					const status = item[stage]?.status;
					return (
						<span key={stage}>
							{stage === 'review' ? '分支评审' : '最终验证'}{' '}
							<Tag
								color={
									!status
										? 'default'
										: ['passed', 'covered'].includes(status)
											? 'green'
											: status === 'failed'
												? 'red'
												: 'orange'
								}
							>
								{status ? label(status) : '暂无回执'}
							</Tag>
						</span>
					);
				})}
			</div>
			<Disclosure
				title={
					'查看验收详情' +
					(item.feedback.length ? ' · ' + item.feedback.length + ' 条反馈' : item.canFeedback ? '与反馈' : '')
				}
			>
				<p>
					{item.id} · 实现步骤 {item.stepIds.join('、') || '未关联'}{' '}
					{item.verificationMethods?.map(label).join(' / ')}
				</p>
				{(['review', 'verification'] as const).map((stage) => {
					const value = item[stage];
					return (
						<div key={stage}>
							<h3>{stage === 'review' ? '分支评审' : '最终验证'}</h3>
							{value ? value.reason : '暂无有效回执'}
							<ul>
								{value?.evidence?.map((e, i) => (
									<li key={i}>
										{e.kind && <Tag>{label(e.kind)}</Tag>}
										{e.observation} ·{' '}
										{stage === 'verification' && e.reference.startsWith('screenshots/') ? (
											<Button
												type="link"
												size="small"
												onClick={() => showScreenshot(item.attemptId, e.reference)}
											>
												查看截图
											</Button>
										) : (
											e.reference
										)}
									</li>
								))}
							</ul>
						</div>
					);
				})}
				<Feedback key={task.revision} task={task} item={item} notify={notify} />
			</Disclosure>
		</article>
	));
	return (
		<>
			{!task.acceptance ? (
				<p>未启用逐项验收</p>
			) : (
				<div className={s.milestones}>
					<b>验收结果</b>
					{task.acceptance.passed > 0 && <Tag color="green">通过 {task.acceptance.passed}</Tag>}
					{task.acceptance.failed > 0 && <Tag color="red">失败 {task.acceptance.failed}</Tag>}
					{task.acceptance.blocked > 0 && <Tag color="orange">受阻 {task.acceptance.blocked}</Tag>}
					{task.acceptance.notCovered > 0 && <Tag>未覆盖 {task.acceptance.notCovered}</Tag>}
					{awaiting > 0 && <Tag>待验证 {awaiting}</Tag>}
				</div>
			)}
			<ScreenshotGallery task={task} shots={shots} onSelect={setSelected} />
			{rows.length > 5 ? <Disclosure title={`查看全部验收项 · ${rows.length}`}>{rows}</Disclosure> : rows}
			<Disclosure title={`留存文件 · ${others.length}`}>
				<p>含历史记录，仅供查阅。历史截图不代表当前验收结果。</p>
				{others.length
					? others.map((a) => {
							const info = screenshotInfo(a.name, task.jiraKey);
							return (
								<div key={a.id}>
									<Button
										type="link"
										style={{ whiteSpace: 'normal', height: 'auto', maxWidth: '100%' }}
										onClick={() => setSelected(a.id)}
									>
										{info ? '留存截图 · ' + info.title + (info.mock ? '（模拟数据）' : '') : a.name}
									</Button>
								</div>
							);
						})
					: '暂无其他文件'}
			</Disclosure>
			<Preview task={task} shots={shots} id={selected} onSelect={setSelected} />
			{!!task.guidance.length && (
				<Disclosure title="人工 Code Review 建议（可选）">
					<Lines title="评审建议" items={task.guidance} />
				</Disclosure>
			)}
		</>
	);
}
function Activity({ task }: { task: Task }) {
	const devActions = { CREATE: '新建', RESUME: '复用', REPLACE: '替换' };
	const coding = task.attempts.filter((a) => a.devAction);
	const attempts = task.attempts.map((a) => (
		<article key={a.id}>
			<b>{a.dev ? devLabel(a.dev) + ' · 步骤 ' + a.step : label(a.role)}</b>
			{a.devAction && (
				<Tag color={a.devAction === 'RESUME' ? 'green' : 'blue'}>{devActions[a.devAction]}</Tag>
			)}{' '}
			<Tag>{a.verdict ? '收到结果 · ' + label(a.verdict) : a.stoppedAt ? '已停止' : '已派发'}</Tag>
			{a.current === false && <Tag>历史回执</Tag>}
			<Disclosure title={a.notes.length ? `查看详情 · ${a.notes.length} 条建议` : '查看派发详情'}>
				{a.sessionRef && (
					<p>
						会话标识 · {a.sessionRef} · {a.incremental ? '提供增量简报' : '完整简报'}
					</p>
				)}
				<small>派发 ID · {a.id}</small>
				<Lines title="问题和建议" items={a.notes} />
			</Disclosure>
		</article>
	));
	const events = task.timeline.map((e) => ({
		content: (
			<>
				{eventLabel(e.label)}
				<br />
				<time>{new Date(e.at).toLocaleString()}</time>
			</>
		),
	}));
	return (
		<div className={s.grid}>
			<div>
				<h2>派发与评审记录</h2>
				{!!coding.length && (
					<p>
						编码派发 {coding.length} 次 · 复用 {coding.filter((a) => a.devAction === 'RESUME').length} 次 ·
						替换 {coding.filter((a) => a.devAction === 'REPLACE').length} 次
					</p>
				)}
				<Lines title="最近评分" items={task.scores} />
				{!attempts.length && <p>暂无派发记录</p>}
				{attempts.slice(0, 3)}
				{attempts.length > 3 && (
					<Disclosure title={`更早的派发 · ${attempts.length - 3}`}>{attempts.slice(3)}</Disclosure>
				)}
			</div>
			<div>
				<h2>时间线</h2>
				<Timeline items={events.slice(0, 5)} />
				{events.length > 5 && (
					<Disclosure title={`更早的活动 · ${events.length - 5}`}>
						<Timeline items={events.slice(5)} />
					</Disclosure>
				)}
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
	const [compactTodos, setCompactTodos] = useState(false);
	const [todoRun, setTodoRun] = useState<{ run: string; token?: string }>();
	const workspaceId = workspace || data.workspace;
	const summary = data.tasks.find((t) => t.jiraKey === key && t.workspace === workspaceId);
	const q = useQuery({
		queryKey: [workspaceId, key, summary?.runId, summary?.revision],
		queryFn: () => detail(key, workspace),
		// Keep the drawer mounted across revisions, never across workspaces, tasks or runs.
		placeholderData: (previous, query) =>
			summary &&
			query?.queryKey[0] === workspaceId &&
			previous?.jiraKey === key &&
			previous.runId === summary.runId
				? previous
				: undefined,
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
	function changeView(view: string) {
		const next = new URLSearchParams(params);
		next.set('view', view);
		setParams(next, { preventScrollReset: true });
	}
	const runKey = `${workspaceId}/${key}/${task.runId}`;
	const { plan, pendingDecision: d } = task;
	const reasons = d?.reasons ?? [];
	const highlights = [...new Set(reasons.filter((reason) => label(reason) !== reason).map(label))];
	const decision = d ? (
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
		<Fragment key={runKey}>
			{holder}
			<Link to="/">← 返回概览</Link>
			<h1>
				{key} {task.title}
			</h1>
			<div className={s.milestones}>
				<Tag color={task.blocker ? 'red' : d ? 'gold' : task.displayStatus === 'Ready' ? 'green' : 'blue'}>
					{statusLabels[task.displayStatus]}
				</Tag>
				{summary && (
					<span>
						{summary.project}
						{workspace && ' · 跨工作区'}
					</span>
				)}
				{task.acceptance && (
					<span>
						验收通过 {task.acceptance.passed}/{task.acceptance.total} 项
					</span>
				)}
				{d && params.get('view') !== 'decision' && (
					<Link
						to={{ search: '?' + new URLSearchParams({ ...Object.fromEntries(params), view: 'decision' }) }}
					>
						{decisionTitle(d)} →
					</Link>
				)}
			</div>
			<WorkflowPanel
				onTodos={(token) => setTodoRun({ run: runKey, token })}
				onNavigate={(view) => {
					changeView(view);
					requestAnimationFrame(() => {
						const target = document.getElementById('workflow-details');
						target?.focus({ preventScroll: true });
						target?.scrollIntoView({ block: 'start' });
					});
				}}
				task={task}
				syncing={q.isPlaceholderData}
			/>
			<TodoList
				syncing={q.isPlaceholderData}
				compact={compactTodos}
				onCompactChange={setCompactTodos}
				open={todoRun?.run === runKey}
				selectedToken={todoRun?.run === runKey ? todoRun.token : undefined}
				onOpenChange={(open) => setTodoRun(open ? { run: runKey } : undefined)}
				task={task}
				workspace={workspaceId}
				notify={(text, ok) => void notice.open({ type: ok ? 'success' : 'error', content: text })}
			/>
			<Disclosure title="运行详情">
				<p>
					状态 {label(task.status)}
					{task.profile && ' · ' + label(task.profile)} · 分支 {task.branch}
				</p>
				<p>
					运行 ID {task.runId ?? '不可用'} · 工作区 {workspace || data.workspace}
				</p>
				下一步 <code>{task.nextAction}</code>
			</Disclosure>
			<HostTools items={task.hostUsage} hosts={task.hosts} />
			{task.blocker && (
				<Alert
					type="error"
					title="任务受阻"
					description={<Disclosure title="查看阻塞原因">{task.blocker}</Disclosure>}
				/>
			)}
			{!!task.warnings.length && (
				<Alert
					type="warning"
					title={
						<Disclosure title={`查看 ${task.warnings.length} 条提醒`}>
							<Lines title="提醒" items={task.warnings} />
						</Disclosure>
					}
				/>
			)}
			<section id="workflow-details" tabIndex={-1}>
				<Tabs
					activeKey={params.get('view') ?? 'plan'}
					onChange={changeView}
					items={[
						{
							key: 'plan',
							label: '需求与计划',
							children: (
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
													title:
														step.id + ' · ' + step.title + ' · ' + devLabel(devOwner(step)),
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
		</Fragment>
	);
}
