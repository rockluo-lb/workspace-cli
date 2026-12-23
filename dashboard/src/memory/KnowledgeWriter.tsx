import { Alert, Button, Drawer, Input, message, Space } from 'antd';
import { useState } from 'react';
import type { LearningItem } from '../../../src/contracts/learning';
import { client } from '../api/client';
import { publishKnowledge } from '../api/memory';
import s from './Palace.module.css';

export function KnowledgeWriter({ workspace, item }: { workspace: string; item: LearningItem }) {
	const meta = item.knowledge!;
	const [open, setOpen] = useState(false);
	const [target, setTarget] = useState(meta.target ?? '');
	const [rule, setRule] = useState(item.text);
	const [preview, setPreview] = useState<Awaited<ReturnType<typeof publishKnowledge>>>();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const reset = () => {
		setPreview(undefined);
		setError('');
	};
	async function submit() {
		setBusy(true);
		try {
			const result = await publishKnowledge({
				workspace,
				revision: item.revision,
				target,
				rule,
				confirm: preview?.token,
			});
			if (!preview) {
				setPreview(result);
				return;
			}
			setOpen(false);
			if (result.warning) void message.warning(result.warning);
			else void message.success('已写入项目文档，未提交 Git');
			await client.invalidateQueries({ queryKey: ['memory'] });
		} catch (e) {
			setPreview(undefined);
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	}
	async function copy() {
		try {
			await navigator.clipboard.writeText(
				[
					'请核对项目现有规范和同类业务实现，仅更新相关文档，保留已有修改，避免重复，不提交 Git。',
					'目标文件：' + (target || '请按项目规范选择'),
					'章节：' + meta.title,
					'适用场景：' + meta.scenario,
					'建议：' + rule,
					'对照：' + meta.comparison,
					'完成后展示差异。',
				].join('\n')
			);
			void message.success('提示词已复制');
		} catch {
			void message.error('无法访问剪贴板，请手动复制。');
		}
	}
	return (
		<>
			<Button onClick={() => setOpen(true)}>采纳并写入</Button>
			<Drawer
				open={open}
				title="写入项目文档"
				onClose={() => {
					if (!busy) {
						setOpen(false);
						reset();
					}
				}}
				size="large"
				footer={
					<Space wrap>
						<Button onClick={copy}>复制提示词</Button>
						<Button
							disabled={busy}
							onClick={() => {
								setOpen(false);
								reset();
							}}
						>
							取消
						</Button>
						<Button type="primary" loading={busy} disabled={!target || !rule.trim()} onClick={submit}>
							{preview ? '确认写入' : '预览差异'}
						</Button>
					</Space>
				}
			>
				<h3>{meta.title}</h3>
				<p>{meta.scenario}</p>
				<p>目标文件 · 当前项目 {workspace}</p>
				<Input
					aria-label="目标文件"
					disabled={busy}
					value={target}
					onChange={(e) => {
						reset();
						setTarget(e.target.value);
					}}
				/>
				<p>
					支持已有 .cursor/rules/*.mdc 和 docs/capabilities/*.md。业务文档可新建。仅追加章节，不替换已有内容。
				</p>
				<Input.TextArea
					aria-label="知识正文"
					disabled={busy}
					value={rule}
					maxLength={600}
					autoSize={{ minRows: 4 }}
					onChange={(e) => {
						reset();
						setRule(e.target.value);
					}}
				/>
				{error && <Alert type="warning" title={error} />}
				{preview && (
					<>
						<h4>{target}</h4>
						<pre className={s.patch}>{preview.diff}</pre>
					</>
				)}
			</Drawer>
		</>
	);
}
