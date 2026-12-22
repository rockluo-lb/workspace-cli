import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Select, Spin, Tabs, Tag, Typography } from 'antd';
import { useSearchParams } from 'react-router';
import type { PalaceOperation, PalaceView } from '../../../src/contracts/palace';
import { palace } from '../api/memory';
import { Disclosure } from '../shared/Disclosure';
import common from '../shared/style.module.css';
import LearningPanel from './LearningPanel';
import s from './Palace.module.css';
import Preferences from './Preferences';
import RecallPanel from './RecallPanel';
import UserSkills from './UserSkills';

const labels = {
	unbound: '未绑定',
	changed: '目录已变更',
	bound: '已绑定',
	staged: '待核对',
	active: '已启用',
	rollback: '已回退',
};
const steps = { bind: '确认绑定', migrate: '备份并导入', enable: '启用项目库', rollback: '导出增量并回退' };
function total(counts: PalaceView['user']) {
	return counts.approved + counts.pending + counts.rejected;
}
function actions(mode: PalaceView['mode']): PalaceOperation[] {
	switch (mode) {
		case 'changed':
		case 'unbound':
			return ['bind'];
		case 'staged':
			return ['enable', 'migrate', 'rollback'];
		case 'active':
			return ['rollback'];
		default:
			return ['migrate'];
	}
}
export default function Palace() {
	const [params, setParams] = useSearchParams();
	return (
		<>
			<h1>记忆宫殿</h1>
			<Tabs
				activeKey={params.get('view') === 'user' ? 'user' : 'project'}
				onChange={(view) => setParams({ ...Object.fromEntries(params), view })}
				tabBarStyle={{ marginBottom: 0 }}
				items={[
					{ key: 'project', label: '项目级', children: <ProjectMemory /> },
					{ key: 'user', label: '用户级技能', children: <UserSkills /> },
				]}
			/>
		</>
	);
}
function ProjectMemory() {
	const [params, setParams] = useSearchParams();
	const selected = params.get('workspace');
	const q = useQuery({ queryKey: ['memory', selected], queryFn: () => palace(selected) });
	const refresh = (
		<Button size="small" type="text" loading={q.isFetching} onClick={() => void q.refetch()}>
			刷新
		</Button>
	);
	if (!q.data) return q.isError ? <Alert type="error" title={q.error.message} action={refresh} /> : <Spin />;
	const { mode, stale, driver, fts, workspace, projectId, scan, revision } = q.data;
	const guidance = q.data.guidance;
	const skills = guidance?.sources.filter((item) => item.kind === 'skill').length ?? 0;
	const review = q.data.review;
	return (
		<>
			{q.isError && <Alert type="error" title={q.error.message} action={refresh} />}
			<div className={common.meta}>
				<Select
					aria-label="项目工作区"
					value={workspace}
					style={{ minWidth: 230 }}
					options={q.data.projects.map((p) => ({ value: p.id, label: p.name + ' · ' + p.id.slice(0, 6) }))}
					onChange={(workspace) => setParams({ view: 'project', workspace })}
				/>
				<Tag color={mode === 'active' ? 'green' : 'blue'}>{labels[mode]}</Tag>
				<span>
					最后同步 {new Date(q.dataUpdatedAt).toLocaleTimeString()} {refresh}
				</span>
			</div>
			{mode === 'changed' && (
				<Alert type="warning" title="本地路径已变更，原项目记忆已隔离。请核对新目录后重新绑定。" />
			)}
			{!driver && (
				<Alert
					type="warning"
					title="请使用支持 node:sqlite 的 Node 24。旧模式可继续使用，已启用的库暂停读写。"
				/>
			)}
			<Tabs
				key={workspace}
				defaultActiveKey={review ? 'learning' : guidance ? 'sources' : 'settings'}
				items={[
					{
						key: 'learning',
						label:
							'经验审核 · ' +
							(q.data.insights?.filter((item) => item.status === 'pending').length ?? 0) +
							' 待审',
						disabled: !review,
						children: <LearningPanel workspace={workspace} items={q.data.insights ?? []} />,
					},
					{
						key: 'preferences',
						label: '偏好裁决 · ' + (review?.pending.length ?? 0),
						disabled: !review,
						children: review && <Preferences workspace={workspace} data={review} />,
					},
					{
						key: 'sources',
						label: '规范与技能 · ' + (guidance?.sources.length ?? 0),
						children: (
							<section>
								{guidance ? (
									<>
										<h2>
											{guidance.sources.length - skills} 份规范 · {skills} 项技能
										</h2>
										<p>
											最近同步于 {new Date(guidance.updatedAt).toLocaleString('zh-CN')}
											，任务初始化、构建上下文和计划评审时自动更新。
										</p>
										{guidance.sources.map((item) => (
											<div key={item.file} className={s.item}>
												<Tag color={item.kind === 'skill' ? 'purple' : 'blue'}>
													{item.kind === 'skill' ? '技能' : '规范'}
												</Tag>
												<b>{item.file}</b>
												{item.description && <div>{item.description}</div>}
											</div>
										))}
									</>
								) : (
									'暂无项目规范与技能'
								)}
							</section>
						),
					},
					{
						key: 'recall',
						label: '检索预览',
						disabled: !review,
						children: <RecallPanel key={revision} workspace={workspace} />,
					},
					{
						key: 'settings',
						label: '项目设置',
						children: (
							<>
								<Disclosure title="工作区详情">
									<p>
										用户经验 {total(q.data.user)} 条 · 项目经验 {total(q.data.project)} 条
									</p>
									<div className={s.row}>
										<span>工作区 {workspace}</span>
										<span>
											目录标识 ·{' '}
											<Typography.Text copyable={{ text: projectId }}>
												{projectId.slice(0, 16)}
											</Typography.Text>
										</span>
										<Tag>
											{!driver ? 'SQLite 不可用' : fts ? 'SQLite · FTS5' : 'SQLite · 仅精确匹配'}
										</Tag>
									</div>
								</Disclosure>
								<section>
									<h2>记忆迁移</h2>
									{stale && <Alert type="warning" title="旧记录有变化，需重新导入并核对。" />}
									<Disclosure title={`查看迁移详情与操作 · 当前目录 ${total(scan.eligible)} 条`}>
										<p>
											旧文件共 {scan.total} 条，仅导入当前工作区的 {total(scan.eligible)}{' '}
											条。以下记录保留在原文件中。
										</p>
										<div className={s.row}>
											<span>全局 {scan.global}</span>
											<span>缺少作用域 {scan.missingScope}</span>
											<span>其他工作区 {scan.other}</span>
											<span>格式异常或重复 {scan.invalid}</span>
										</div>
										{driver && (
											<>
												<p>
													在所选项目根目录执行命令，完成后点击上方「刷新」。
													{stale
														? '旧文件有变化，请重新导入并核对。'
														: mode === 'staged'
															? '请核对数量和样本后再启用。'
															: mode === 'active'
																? '回退会保留 SQLite 文件，恢复旧文件读写。'
																: '导入会先备份原文件，启用前仍使用旧文件。'}
												</p>
												{actions(mode)
													.filter((action) => !stale || action !== 'enable')
													.map((action) => (
														<div className={s.command} key={action}>
															<b>{steps[action]}</b>
															<Typography.Text code copyable>
																{'vibe memory ' + action + ' --revision ' + revision}
															</Typography.Text>
														</div>
													))}
											</>
										)}
									</Disclosure>
								</section>
							</>
						),
					},
				]}
			/>
		</>
	);
}
