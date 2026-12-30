import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Select, Spin, Tabs, Tag } from 'antd';
import { useSearchParams } from 'react-router';
import { KnowledgePanel } from './KnowledgePanel';

import { palace, privateMemory } from '../api/memory';
import common from '../shared/style.module.css';
import LearningPanel from './LearningPanel';
import s from './Palace.module.css';
import Preferences from './Preferences';
import { ProjectSettings } from './ProjectSettings';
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
export default function Palace() {
	const [params, setParams] = useSearchParams();
	return (
		<>
			<h1>记忆宫殿</h1>
			<Tabs
				activeKey={params.get('view') === 'user' ? 'user' : 'project'}
				onChange={(view) => {
					const next = new URLSearchParams(params);
					next.set('view', view);
					setParams(next);
				}}
				tabBarStyle={{ marginBottom: 0 }}
				items={[
					{ key: 'project', label: '项目', children: <ProjectMemory /> },
					{ key: 'user', label: '私人', children: <PrivateMemory /> },
				]}
			/>
		</>
	);
}
function ProjectMemory() {
	const [params, setParams] = useSearchParams();
	const selected = params.get('workspace') === 'user' ? null : params.get('workspace');
	const q = useQuery({ queryKey: ['memory', selected], queryFn: () => palace(selected) });
	const refresh = (
		<Button size="small" type="text" loading={q.isFetching} onClick={() => void q.refetch()}>
			刷新
		</Button>
	);
	if (!q.data) return q.isError ? <Alert type="error" title={q.error.message} action={refresh} /> : <Spin />;
	const { mode, driver, workspace } = q.data;
	const projects = q.data.projects;
	const mock = projects.some((p) => p.id === workspace && p.playground);
	const options = [false, true]
		.map((playground) => ({
			label: playground ? 'Mock 演练项目' : '正式项目',
			options: projects
				.filter((p) => !!p.playground === playground)
				.map((p) => ({ value: p.id, label: p.playground ? p.name : p.name + ' · ' + p.id.slice(0, 6) })),
		}))
		.filter((group) => group.options.length);
	const guidance = q.data.guidance;
	const skills = guidance?.sources.filter((item) => item.kind === 'skill').length ?? 0;

	return (
		<>
			{q.isError && <Alert type="error" title={q.error.message} action={refresh} />}
			<div className={common.meta}>
				<Select
					aria-label="项目工作区"
					value={workspace}
					style={{ minWidth: 230 }}
					options={options}
					onChange={(workspace) => setParams({ view: 'project', workspace })}
				/>
				<Tag color={mode === 'active' ? 'green' : 'blue'}>{labels[mode]}</Tag>
				<span>
					最后同步 {new Date(q.dataUpdatedAt).toLocaleTimeString()} {refresh}
				</span>
			</div>
			{mock && (
				<Alert
					type="info"
					title="Mock 演练项目 · 审核与召回仅作用于模拟项目记忆库。顶部「私人」仍为正式私人库。"
				/>
			)}
			{mode === 'changed' && (
				<Alert type="warning" title="本地路径已变更，原项目记忆已隔离。请核对新目录后重新绑定。" />
			)}
			{!driver && (
				<Alert
					type="warning"
					title="请使用支持 node:sqlite 的 Node 24。旧模式可继续使用，已启用的库暂停读写。"
				/>
			)}
			<MemoryTabs
				key={workspace}
				{...q.data}
				sourcesFirst={!!guidance}
				sourceLabel={'规范与技能 · ' + (guidance?.sources.length ?? 0)}
				sources={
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
				}
				settings={<ProjectSettings mock={mock} data={q.data} />}
			/>
		</>
	);
}

function PrivateMemory() {
	const q = useQuery({ queryKey: ['memory', 'user'], queryFn: privateMemory });
	const items = q.data?.insights ?? [];
	return (
		<>
			<div className={common.meta}>
				<Tag color="blue">仅本机</Tag>
				<span>同一账号跨项目共用，项目偏好优先。</span>
				<Button size="small" type="text" loading={q.isFetching} onClick={() => void q.refetch()}>
					刷新
				</Button>
			</div>
			{q.isError && <Alert type="error" title={q.error.message} />}
			{q.isPending ? (
				<Spin />
			) : (
				<MemoryTabs
					workspace="user"
					insights={items}
					review={q.data?.review}
					sourcesFirst
					sourceLabel="规范与技能"
					sources={<UserSkills />}
					settings={
						<section>
							<h2>私人记忆</h2>
							<p>
								经验共 {items.length} 条，已批准 {items.filter((i) => i.status === 'approved').length}{' '}
								条。可在经验审核中拒绝已批准的经验，在偏好裁决中撤销偏好。
							</p>
							<p>
								私人记忆保存在本机，无需绑定项目。项目任务不会自动写入私人经验，技能需在任务中主动引用。
							</p>
						</section>
					}
				/>
			)}
		</>
	);
}

function MemoryTabs({
	workspace,
	review,
	insights,
	revision,
	sourcesFirst,
	sourceLabel,
	sources,
	settings,
}: Pick<Awaited<ReturnType<typeof palace>>, 'workspace' | 'review' | 'insights'> & {
	revision?: string;
	sourcesFirst: boolean;
	sourceLabel: string;
	sources: React.ReactNode;
	settings: React.ReactNode;
}) {
	const [params] = useSearchParams();
	const selected = workspace === 'user' ? [] : params.getAll('task');
	const scoped = (insights ?? []).filter(
		(item) =>
			!selected.length || (item.tasks.length ? item.tasks : ['未关联任务']).some((key) => selected.includes(key))
	);
	return (
		<Tabs
			key={workspace}
			defaultActiveKey={review ? 'learning' : sourcesFirst ? 'sources' : 'settings'}
			items={[
				{
					key: 'learning',
					label:
						(workspace === 'user' ? '经验审核 · ' : '知识沉淀 · ') +
						scoped.filter((item) => (workspace === 'user' || item.knowledge) && item.status === 'pending')
							.length +
						(workspace === 'user' ? ' 待审' : ' 待决策'),
					disabled: !review,
					children:
						workspace !== 'user' ? (
							<KnowledgePanel scoped={scoped} workspace={workspace} items={insights ?? []} />
						) : (
							<LearningPanel workspace={workspace} items={insights ?? []} />
						),
				},
				{
					key: 'preferences',
					label: '偏好裁决 · ' + (review?.pending.length ?? 0),
					disabled: !review,
					children: review && <Preferences workspace={workspace} data={review} />,
				},
				{
					key: 'sources',
					label: sourceLabel,
					children: sources,
				},
				{
					key: 'recall',
					label: '检索预览',
					disabled: !review,
					children: <RecallPanel key={revision} workspace={workspace} />,
				},
				{
					key: 'settings',
					label: '设置',
					children: settings,
				},
			]}
		/>
	);
}
