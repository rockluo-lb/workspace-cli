import { Button, Tag } from 'antd';
import { useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import { Disclosure } from '../../shared/Disclosure';
import s from '../../shared/style.module.css';
import { label } from '../../shared/taskLabels';
import { Lines } from '../TaskText';
import { Preview, ScreenshotGallery } from './Evidence';
import { Feedback } from './Feedback';
import { currentScreenshots, screenshotInfo, screenshotName } from './screenshots';
export function Acceptance({ task, notify }: { task: Task; notify: (text: string, ok: boolean) => void }) {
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
