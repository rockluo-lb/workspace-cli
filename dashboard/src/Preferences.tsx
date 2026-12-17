import { Input, Select, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import type { Preferences } from '../../src/contracts/preferences';
import { Disclosure } from './Disclosure';
import s from './Palace.module.css';

const scopes = { project: '项目例外', user: '个人偏好' };
const labels = { ...scopes, once: '仅本次', keep: '保留旧值', defer: '暂缓' };
const roles = {
	'all': '全部角色',
	'lead': '负责人',
	'coding': '开发',
	'verify': '验证',
	'plan-review': '方案审核',
	'branch-review': '分支审核',
};
const hints = {
	user: '更新个人默认值，适用于本机其他目录。已有项目例外会保留。',
	project: '只修改当前目录的设置，保留个人默认值。',
	once: '只记录本次任务选择，不修改长期偏好或任务审批。',
	keep: '拒绝这条建议，保留现有设置。',
	defer: '保留在待处理列表，原确认命令将失效。',
};
type Pending = Preferences['pending'][number];
function Decision({ item }: { item: Pending }) {
	const [choice, setChoice] = useState<keyof typeof labels>();
	return (
		<div className={s.item}>
			<div className={s.row}>
				<b>{item.topic}</b>
				<Tag>{roles[item.role]}</Tag>
				{item.conflict && <Tag color="orange">值冲突</Tag>}
				{item.deferred && <Tag>已暂缓</Tag>}
				{item.strict && <Tag>Strict</Tag>}
			</div>
			{!!item.previous.length && (
				<Disclosure title={`对比已有偏好 · ${item.previous.length} 条`}>
					{item.previous.map((old) => (
						<p key={old.id}>
							<small>
								{scopes[old.scope]} · {roles[old.role]} · v{old.version}
							</small>
							{old.value} <small>（{old.sources.join('、')}）</small>
						</p>
					))}
				</Disclosure>
			)}
			<p>
				<Tag color="blue">建议值</Tag>
				<b>{item.value}</b>
			</p>
			{item.task && <small>任务 · {item.task}</small>}
			<Disclosure title="查看来源">{item.sources.join('、')}</Disclosure>
			<div className={s.row}>
				<Select
					aria-label="选择作用范围"
					style={{ width: 170 }}
					placeholder="选择作用范围"
					value={choice}
					onChange={setChoice}
					options={item.options.map((value) => ({ value, label: labels[value] }))}
				/>
				{choice && <span>{hints[choice]}</span>}
			</div>
			{choice &&
				(item.strict && choice !== 'defer' ? (
					<p>
						需由已登记的宿主签名。签名内容{' '}
						<Typography.Text code copyable>
							{'vibe-memory-v1:' + item.revision + ':' + choice}
						</Typography.Text>
					</p>
				) : (
					<Typography.Text code copyable>
						{'vibe memory resolve --choice ' + choice + ' --revision ' + item.revision}
					</Typography.Text>
				))}
		</div>
	);
}
export default function PreferencePanel({ data }: { data: Preferences }) {
	const [query, setQuery] = useState('');
	const match = ({ topic }: { topic: string }) => topic.includes(query.trim().toLowerCase());
	const pending = data.pending.filter(match);
	const history = data.history.filter(match);
	const active = history.filter((item) => item.current && !item.archived);
	const decisions = data.decisions.filter(match);
	return (
		<section>
			<div className={s.row}>
				<h2>偏好与裁决</h2>
				<Input
					allowClear
					style={{ maxWidth: 260 }}
					aria-label="按主题筛选"
					placeholder="按主题筛选"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
				/>
			</div>
			<p>在当前目录执行复制的命令，然后刷新查看结果。符合条件的偏好仅影响后续简报。</p>
			<Tabs
				items={[
					{
						key: 'pending',
						label: '待处理 · ' + pending.length,
						children: pending.length ? (
							pending.map((item) => <Decision key={item.revision} item={item} />)
						) : (
							<p>暂无匹配的待处理提案。</p>
						),
					},
					{
						key: 'active',
						label: '当前偏好 · ' + active.length,
						children: active.length ? (
							active.map((item) => (
								<div key={item.id} className={s.item}>
									<Tag color={item.scope === 'user' ? 'blue' : 'green'}>{scopes[item.scope]}</Tag>
									<b>{item.topic}</b> · {roles[item.role]} · v{item.version}
									<p>{item.value}</p>
									<Disclosure title="查看来源">{item.sources.join('、')}</Disclosure>
									{item.undo && (
										<details>
											<summary>撤销此版本</summary>
											<p>恢复上一版本。首个版本将归档。</p>
											<Typography.Text code copyable>
												{'vibe memory undo --revision ' + item.undo}
											</Typography.Text>
										</details>
									)}
								</div>
							))
						) : (
							<p>暂无匹配的偏好。</p>
						),
					},
					{
						key: 'history',
						label: '版本与裁决记录',
						children: (
							<>
								{history.length === 0 && decisions.length === 0 && <p>暂无匹配的历史记录。</p>}
								{history.map((item) => (
									<div key={item.id + item.version} className={s.item}>
										<small>
											{new Date(item.time).toLocaleString()} · {scopes[item.scope]} ·{' '}
											{roles[item.role]} · v{item.version}
										</small>
										<div>
											{item.topic} · {item.archived ? '已归档' : item.value}
										</div>
										<small>{item.sources.join('、')}</small>
									</div>
								))}
								{decisions.map((item, i) => (
									<p key={item.id + item.time + i}>
										<small>
											{new Date(item.time).toLocaleString()} · {item.task}{' '}
										</small>
										{item.topic} · {labels[item.choice as keyof typeof labels]}
									</p>
								))}
							</>
						),
					},
				]}
			/>
			<details>
				<summary>如何添加偏好</summary>
				<p>使用独立来源标识提出建议，核对后再确认。下面是一个示例。</p>
				<Typography.Text code copyable>
					vibe memory propose --topic tests.policy --value '按需新增单元测试' --source manual-1
				</Typography.Text>
			</details>
		</section>
	);
}
