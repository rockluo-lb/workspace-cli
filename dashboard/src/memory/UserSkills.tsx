import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Input, Modal, Popconfirm, Spin, Tag, Typography } from 'antd';
import { useState } from 'react';
import { skillChange, type LinkedDirectory, type SkillDocument } from '../../../src/contracts/user-skills';
import { linkedSkill, saveSkill, userSkill, userSkills } from '../api/memory';
import { Disclosure } from '../shared/Disclosure';
import s from './Palace.module.css';

function Editor({
	initial,
	close,
	refresh,
}: {
	initial?: SkillDocument;
	close: () => void;
	refresh: () => Promise<unknown>;
}) {
	const [name, setName] = useState(initial?.name ?? '');
	const [content, setContent] = useState(initial?.content ?? '');
	const [deleting, setDeleting] = useState(false);
	const mutation = useMutation({
		mutationFn: saveSkill,
		onSuccess: async () => {
			await refresh();
			close();
		},
	});
	const input = skillChange.safeParse(
		deleting && initial
			? { action: 'delete', name, revision: initial.revision }
			: initial
				? { action: 'update', name, content, revision: initial.revision }
				: { action: 'create', name, content }
	);
	const busy = mutation.isPending;
	return (
		<Modal
			open
			title={deleting ? '删除 Skill' : initial ? '编辑 Skill' : '新建 Skill'}
			width={deleting ? 440 : 720}
			closable={!busy}
			keyboard={!busy}
			mask={{ closable: false }}
			onCancel={() => {
				if (deleting) {
					mutation.reset();
					setDeleting(false);
				} else close();
			}}
			cancelText="取消"
			cancelButtonProps={{ disabled: busy }}
			footer={
				deleting
					? (_, { OkBtn }) => (
							<>
								<Button
									autoFocus
									disabled={busy}
									onClick={() => {
										mutation.reset();
										setDeleting(false);
									}}
								>
									取消
								</Button>
								<OkBtn />
							</>
						)
					: undefined
			}
			okText={deleting ? '确认删除' : '保存'}
			confirmLoading={busy}
			okButtonProps={{
				danger: deleting,
				disabled: !input.success || (!deleting && initial?.content === content),
			}}
			onOk={() => {
				if (input.success) mutation.mutate(input.data);
			}}
		>
			{deleting ? (
				<p>将从用户目录删除「{name}」的 SKILL.md。所有项目都将无法再引用此文件，已保存的任务快照不受影响。</p>
			) : (
				<>
					<label>
						名称
						<Input
							disabled={!!initial || busy}
							value={name}
							maxLength={64}
							placeholder="例如 code-review"
							onChange={(e) => setName(e.target.value)}
						/>
					</label>
					<Typography.Text type="secondary">
						使用小写英文字母、数字和单个连字符，最长 64 个字符。
					</Typography.Text>
					<label className={s.editor}>
						SKILL.md
						<Input.TextArea
							value={content}
							disabled={busy}
							maxLength={65536}
							rows={12}
							placeholder="用 Markdown 描述适用场景、执行步骤和注意事项。"
							onChange={(e) => setContent(e.target.value)}
						/>
					</label>
					{initial && (
						<Button
							danger
							type="text"
							disabled={busy}
							onClick={() => {
								mutation.reset();
								setDeleting(true);
							}}
						>
							删除 Skill
						</Button>
					)}
				</>
			)}
			{mutation.error && <Alert type="error" title={mutation.error.message} />}
		</Modal>
	);
}

function CopySkill({ file }: { file: string }) {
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
function ImportDirectory({ refresh }: { refresh: Refresh }) {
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

function LinkedSkills({ link, refresh }: { link: LinkedDirectory; refresh: Refresh }) {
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

export default function UserSkills() {
	const q = useQuery({
		queryKey: ['user-skills'],
		queryFn: userSkills,
		refetchInterval: false,
		refetchOnWindowFocus: false,
	});
	const [editor, setEditor] = useState<{ initial?: SkillDocument }>();
	const read = useMutation({ mutationFn: userSkill, onSuccess: (initial) => setEditor({ initial }) });
	const data = q.data;
	return (
		<section>
			<div className={s.heading}>
				<h2>
					用户记忆目录 · Skills{' '}
					{data && <small>{data.names.length + data.links.reduce((n, l) => n + l.items.length, 0)} 个</small>}
				</h2>
				<div className={s.row}>
					<Button type="text" loading={q.isFetching} onClick={() => void q.refetch()}>
						刷新列表
					</Button>
					{data && <ImportDirectory refresh={q.refetch} />}
					<Button type="primary" disabled={!data || read.isPending} onClick={() => setEditor({})}>
						新建 Skill
					</Button>
				</div>
			</div>
			{q.isPending && <Spin />}
			{q.isError && (
				<Alert
					type="error"
					title="无法打开用户目录，请检查 VIBE_STATE_ROOT 和目录权限。"
					description={q.error.message}
				/>
			)}
			{read.error && <Alert type="error" title={read.error.message} />}
			{data && (
				<>
					<Disclosure title="查看本地目录与使用方式">
						<p>
							当前用户跨项目共享，无需绑定项目。将引用参数追加到 <code>vibe start</code>{' '}
							命令即可在新任务中使用。
						</p>
						<Typography.Text type="secondary" copyable>
							{data.directory}
						</Typography.Text>
					</Disclosure>
					{!data.names.length && !data.links.length && (
						<Empty
							image={Empty.PRESENTED_IMAGE_SIMPLE}
							description="目录为空，可导入本机目录或新建 Skill。"
						/>
					)}
					{data.names.length > 0 && <h3>自建 Skill</h3>}
					{data.names.map((name) => {
						const file = data.directory + '/' + name + '/SKILL.md';
						return (
							<div className={s.skill} key={name}>
								<strong>{name}</strong>
								<div className={s.row}>
									<CopySkill file={file} />
									<Button
										loading={read.isPending && read.variables === name}
										disabled={read.isPending}
										onClick={() => read.mutate(name)}
									>
										查看 / 编辑
									</Button>
								</div>
							</div>
						);
					})}
					{data.links.map((link) => (
						<LinkedSkills key={link.id} link={link} refresh={q.refetch} />
					))}
				</>
			)}
			{editor && <Editor initial={editor.initial} refresh={q.refetch} close={() => setEditor(undefined)} />}
		</section>
	);
}
