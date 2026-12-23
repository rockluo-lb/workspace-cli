import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, Typography } from 'antd';
import { useState } from 'react';
import { skillChange, type SkillDocument } from '../../../src/contracts/user-skills';
import { saveSkill } from '../api/memory';
import s from './Palace.module.css';

export function SkillEditor({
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
