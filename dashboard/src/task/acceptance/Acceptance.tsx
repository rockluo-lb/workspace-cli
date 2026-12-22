import { Button, Drawer, Tag } from 'antd';
import { useState } from 'react';
import type { Task } from '../../../../src/contracts/dashboard';
import { Disclosure } from '../../shared/Disclosure';
import s from '../../shared/style.module.css';
import { label } from '../../shared/taskLabels';
import { DetailIcon } from '../DetailIcon';
import { Lines } from '../TaskText';
import styles from './Acceptance.module.css';
import { Preview, ScreenshotGallery } from './Evidence';
import { Feedback } from './Feedback';
import { currentScreenshots, screenshotInfo, screenshotName } from './screenshots';
export function Acceptance({ task, notify }: { task: Task; notify: (text: string, ok: boolean) => void }) {
	const [selected, setSelected] = useState('');
	const shots = currentScreenshots(task);
	const [criterion, setCriterion] = useState<string>();
	const item = task.matrix.find((row) => row.id === criterion);
	const [showFiles, setShowFiles] = useState(false);
	function showScreenshot(attempt: string | undefined, reference: string) {
		const name = screenshotName(attempt, reference);
		setSelected(task.artifacts.find((a) => a.name === name)?.id ?? 'missing');
	}
	const others = task.artifacts.filter((a) => !shots.has(a.id));
	const awaiting = task.matrix.filter((item) => !item.verification).length;
	return (
		<>
			<div className={shots.size ? styles.columns : undefined}>
				<div>
					{!task.acceptance ? (
						<p>未启用逐项验收</p>
					) : (
						<div className={s.milestones}>
							<h2 className={styles.title}>验收清单</h2>
							{task.acceptance.passed > 0 && (
								<Tag color="green">
									{task.acceptance.passed} / {task.acceptance.total} 通过
								</Tag>
							)}
							{task.acceptance.failed > 0 && <Tag color="red">失败 {task.acceptance.failed}</Tag>}
							{task.acceptance.blocked > 0 && <Tag color="orange">受阻 {task.acceptance.blocked}</Tag>}
							{task.acceptance.notCovered > 0 && <Tag>未覆盖 {task.acceptance.notCovered}</Tag>}
							{awaiting > 0 && <Tag>待验证 {awaiting}</Tag>}
						</div>
					)}

					{task.matrix.map((row, index) => {
						const review = row.review?.status;
						const status = row.verification?.status ?? (review === 'covered' ? undefined : review);
						const photos = [...shots.values()].filter((shot) => shot.criteria.has(row.id)).length;
						const title = row.text.replace(/^AC\s*\d+\s*[:：.·-]\s*/i, '') || row.text;
						return (
							<button
								className={styles.row}
								key={row.id}
								onClick={() => setCriterion(row.id)}
								aria-haspopup="dialog"
							>
								<span className={styles.id}>AC{String(index + 1).padStart(2, '0')}</span>
								<span className={styles.text} title={row.text}>
									{title}
								</span>
								{photos > 0 && (
									<span className={styles.photos} aria-label={photos + ' 张截图'}>
										<DetailIcon name="photo" />
										{photos}
									</span>
								)}
								{!!row.feedback.length && (
									<span className={styles.photos}>
										<DetailIcon name="review" />
										{row.feedback.length}
									</span>
								)}
								{status === 'passed' ? (
									<span className={styles.passed} aria-label="通过">
										<DetailIcon name="check" />
									</span>
								) : (
									<Tag
										color={
											status === 'failed' ? 'red' : status === 'blocked' ? 'orange' : 'default'
										}
									>
										{status ? (row.verification ? '' : '评审') + label(status) : '待验证'}
									</Tag>
								)}
								<span aria-hidden="true">›</span>
							</button>
						);
					})}
					<div className={styles.extra}>
						<Button
							size="small"
							type="text"
							icon={<DetailIcon name="doc" />}
							onClick={() => setShowFiles(true)}
						>
							留存文件 · {others.length}
						</Button>
						{!!task.guidance.length && (
							<Disclosure title="人工评审建议（可选）">
								<Lines title="评审建议" items={task.guidance} />
							</Disclosure>
						)}
					</div>
				</div>
				<ScreenshotGallery task={task} shots={shots} onSelect={setSelected} />
			</div>
			<Drawer
				open={!!item}
				size="min(620px,100vw)"
				onClose={() => setCriterion(undefined)}
				title="验收详情与反馈"
			>
				{item && (
					<div className={styles.details}>
						<p>{item.text}</p>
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
						<Feedback key={item.id + task.revision} task={task} item={item} notify={notify} />
					</div>
				)}
			</Drawer>
			<Drawer
				open={showFiles}
				onClose={() => setShowFiles(false)}
				title={'留存文件 · ' + others.length}
				size="min(620px,100vw)"
			>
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
			</Drawer>
			<Preview task={task} shots={shots} id={selected} onSelect={setSelected} />
		</>
	);
}
