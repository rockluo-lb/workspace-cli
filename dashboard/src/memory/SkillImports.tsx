import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, Popconfirm, Spin, Tag, Typography } from 'antd';
import { useState } from 'react';
import { type LinkedDirectory } from '../../../src/contracts/user-skills';
import { linkedSkill, saveSkill } from '../api/memory';
import { Disclosure } from '../shared/Disclosure';
import s from './Palace.module.css';

export function CopySkill({ file }: { file: string }) {
	const command = "--skill '" + file.replaceAll("'", "'\\''") + "'";
	return (
		<Typography.Text
			copyable={{
				text: command,
				icon: ['复制引用参数', '已复制'],
				tooltips: ['复制 --skill 参数', '已复制'],
			}}
		/>
	);
}

type Refresh = () => Promise<unknown>;
export function ImportDirectory({ refresh }: { refresh: Refresh }) {
	const [source, setSource] = useState<string>();
	const save = useMutation({
		mutationFn: saveSkill,
		onSuccess: async () => {
			await refresh();
			setSource(undefined);
		},
	});
	return (
		<>
			<Button
				onClick={() => {
					save.reset();
					setSource('');
				}}
			>
				导入目录
			</Button>
			<Modal
				open={source !== undefined}
				title="导入本机 Skill 目录"
				okText="建立软链接"
				cancelText="取消"
				confirmLoading={save.isPending}
				okButtonProps={{ disabled: !source?.trim() }}
				onCancel={() => {
					if (!save.isPending) setSource(undefined);
				}}
				onOk={() => {
					if (source?.trim()) save.mutate({ action: 'import', source });
				}}
			>
				<p>
					输入运行 Vibe 的设备上的目录路径。可导入单个 Skill，或包含多个 Skill
					的父目录。仅识别当前目录或一级子目录中的 SKILL.md。
				</p>
				<Input
					aria-label="来源目录"
					value={source ?? ''}
					placeholder="~/.codex/skills"
					disabled={save.isPending}
					onChange={(e) => setSource(e.target.value)}
				/>
				<div className={s.row}>
					{['~/.codex/skills', '~/.agents/skills', '~/.claude/skills'].map((dir) => (
						<Button type="link" key={dir} disabled={save.isPending} onClick={() => setSource(dir)}>
							{dir}
						</Button>
					))}
				</div>
				<p>仅建立软链接，Vibe 始终只读。仅手动同步会更新链接清单，解除链接会保留源文件。</p>
				{save.error && <Alert type="error" title={save.error.message} />}
			</Modal>
		</>
	);
}

export function LinkedSkills({ link, refresh }: { link: LinkedDirectory; refresh: Refresh }) {
	const [preview, setPreview] = useState<LinkedDirectory['items'][number]>();
	const read = useQuery({
		queryKey: ['linked-skill', link.id, preview?.key],
		queryFn: () => linkedSkill(link.id, preview!.key),
		enabled: !!preview,
		gcTime: 0,
		refetchInterval: false,
		refetchOnWindowFocus: false,
	});
	const change = useMutation({
		mutationFn: saveSkill,
		onSuccess: async () => {
			await refresh();
		},
	});
	return (
		<div className={s.linkGroup}>
			<div className={s.heading}>
				<div>
					<Tag color="blue">软链接 · 只读</Tag>
					<strong title={link.source}>{link.source.split(/[\\/]/).slice(-2).join('/')}</strong> ·{' '}
					{link.items.length} 个
				</div>
				<div className={s.row}>
					<Popconfirm
						title="同步整个来源目录？"
						description={`将重新链接 ${link.source} 中所有 Skill，包括之前单独解除的项，并移除已不存在的项。`}
						okText="确认同步"
						cancelText="取消"
						cancelButtonProps={{ autoFocus: true }}
						onConfirm={() => change.mutate({ action: 'sync', id: link.id })}
					>
						<Button disabled={change.isPending}>手动同步</Button>
					</Popconfirm>
					<Popconfirm
						title="解除整个目录的链接？"
						description={`解除 ${link.source}，源文件和已有任务快照保留。`}
						okText="解除链接"
						cancelText="取消"
						cancelButtonProps={{ autoFocus: true }}
						onConfirm={() => change.mutate({ action: 'unlink', id: link.id })}
					>
						<Button type="text" disabled={change.isPending}>
							解除目录
						</Button>
					</Popconfirm>
				</div>
			</div>
			{change.error && <Alert type="error" title={change.error.message} />}
			{link.legacy ? (
				<Alert type="info" title="旧版目录链接，请手动同步后逐项管理。" />
			) : (
				!link.items.length && <p>暂无链接。手动同步可重新导入此目录的 Skill。</p>
			)}
			<Disclosure title="查看来源目录与 Skill 列表">
				<Typography.Text copyable>{link.source}</Typography.Text>
				{link.items.map((item) => (
					<div className={s.skill} key={item.key}>
						<strong>{item.name}</strong>
						<div className={s.row}>
							<CopySkill file={item.file} />
							<Button onClick={() => setPreview(item)}>查看</Button>
							<Popconfirm
								title={'解除「' + item.name + '」的链接？'}
								description="保留源文件和其他链接。只有手动同步此目录才会重新导入。"
								okText="确认解除"
								cancelText="取消"
								cancelButtonProps={{ autoFocus: true }}
								onConfirm={() => change.mutate({ action: 'unlink', id: link.id, key: item.key })}
							>
								<Button type="text" danger disabled={change.isPending}>
									解除链接
								</Button>
							</Popconfirm>
						</div>
					</div>
				))}
			</Disclosure>
			<Modal
				open={!!preview}
				title={preview?.name + ' · 只读'}
				width={720}
				footer={null}
				onCancel={() => setPreview(undefined)}
			>
				{read.isError ? (
					<Alert type="error" title="无法预览，请检查源文件是否可读且不超过 1 MiB。" />
				) : read.isPending ? (
					<Spin />
				) : (
					<pre className={s.preview}>{read.data}</pre>
				)}
			</Modal>
		</div>
	);
}
