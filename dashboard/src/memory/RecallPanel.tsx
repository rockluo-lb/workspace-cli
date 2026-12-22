import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Input, Select, Tag } from 'antd';
import { useState } from 'react';
import type { RecallRequest } from '../../../src/contracts/recall';
import { previewRecall } from '../api/memory';
import s from './Palace.module.css';

const roles = {
	'lead': '负责人',
	'coding': '开发',
	'branch-review': '分支审核',
	'plan-review': '方案审核',
	'verify': '验证',
};
const profiles = { quick: '快速', standard: '标准', complex: '复杂' };
const options = (items: Record<string, string>) => Object.entries(items).map(([value, label]) => ({ value, label }));
const reasons: Record<string, string> = {
	path: '文件路径',
	terms: '关键词',
	fts5: '全文检索',
	exact: '精确匹配',
	decision: '决策',
	review: '复盘',
	finding: '问题',
	files: '文件',
	project: '项目例外',
	user: '个人偏好',
	topic: '主题',
	all: '全部角色',
	value: '正文',
	...roles,
};
export default function RecallPanel({ workspace }: { workspace: string }) {
	const [role, setRole] = useState<RecallRequest['role']>('coding');
	const [profile, setProfile] = useState<RecallRequest['profile']>('standard');
	const [query, setQuery] = useState('');
	const [file, setFile] = useState('');
	const { mutate, data, isPending, error, reset } = useMutation({
		mutationFn: (input: RecallRequest) => previewRecall(input, workspace),
	});
	const summary = data?.summary;
	return (
		<section>
			<h2>角色检索预览</h2>
			<form
				className={s.search}
				onChange={reset}
				onSubmit={(e) => {
					e.preventDefault();
					mutate({
						role,
						profile,
						query: query.trim() || file.trim(),
						files: file.trim() ? [file.trim()] : [],
					});
				}}
			>
				<Select
					aria-label="检索角色"
					value={role}
					options={options(roles)}
					onChange={(v) => {
						setRole(v);
						reset();
					}}
				/>
				<Select
					aria-label="任务等级"
					value={profile}
					options={options(profiles)}
					onChange={(v) => {
						setProfile(v);
						reset();
					}}
				/>
				<Input
					aria-label="任务关键词"
					maxLength={600}
					placeholder="任务主题、验收条件或组件名"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
				/>
				<Input
					aria-label="关联文件"
					maxLength={240}
					placeholder="文件路径（选填）"
					value={file}
					onChange={(e) => setFile(e.target.value)}
				/>
				<Button type="primary" htmlType="submit" disabled={!query.trim() && !file.trim()} loading={isPending}>
					检索
				</Button>
			</form>
			{error && <Alert type="error" title={error.message} />}
			{!data && (
				<p>
					<small>只检索当前目录和本机个人偏好。预览不包含特定工单的一次性决定。</small>
				</p>
			)}
			{summary && (
				<div className={s.row}>
					<b>
						命中 {summary.count} / {summary.max.items} 条
					</b>
					<span>
						估算 {summary.used} / {summary.max.tokens} tokens
					</span>
					<small>
						跳过冲突 {summary.omitted.conflict} · 超出预算 {summary.omitted.budget} · 不相关{' '}
						{summary.omitted.unrelated}
					</small>
				</div>
			)}
			{data?.selected.map((row) => (
				<div key={row.id} className={s.item}>
					<Tag>v{row.version}</Tag>
					<small>
						{row.reason
							.split('/')
							.map((word) => reasons[word] ?? word)
							.join(' · ')}{' '}
						· {row.id.slice(0, 12)}
					</small>
					<div>{row.text}</div>
				</div>
			))}
			{data && !data.selected.length && <p>当前条件下没有符合要求的记忆。</p>}
		</section>
	);
}
