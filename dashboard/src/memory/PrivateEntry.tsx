import { useMutation } from '@tanstack/react-query';
import { Button, Input, Modal, message } from 'antd';
import { useState } from 'react';
import { client } from '../api/client';
import { decideMemory } from '../api/memory';

export function PrivateEntry({ preference = false }: { preference?: boolean }) {
	const [open, setOpen] = useState(false);
	const [topic, setTopic] = useState('');
	const [value, setValue] = useState('');
	const title = preference ? '新增私人偏好' : '新增私人经验';
	const save = useMutation({
		mutationFn: () =>
			decideMemory(
				preference
					? { workspace: 'user', type: 'addPreference', topic, value }
					: { workspace: 'user', type: 'addLesson', text: value }
			),
		onSuccess: () => {
			setOpen(false);
			setTopic('');
			setValue('');
			void message.success('已提交，请在待审列表中确认');
			return client.invalidateQueries({ queryKey: ['memory', 'user'] });
		},
		onError: (error) => void message.error(error.message),
	});
	return (
		<>
			<Button type="primary" onClick={() => setOpen(true)}>
				{title}
			</Button>
			<Modal
				title={title}
				open={open}
				onCancel={() => setOpen(false)}
				okText="提交审核"
				cancelText="取消"
				confirmLoading={save.isPending}
				onOk={() => save.mutate()}
				okButtonProps={{
					disabled: !value.trim() || (preference && !/^[a-z][a-z0-9._-]{0,79}$/i.test(topic.trim())),
				}}
			>
				<p>确认后可跨项目使用，请勿填写项目专属信息或敏感内容。</p>
				{preference && (
					<Input
						aria-label="偏好主题"
						placeholder="主题以英文字母开头，如 tests.policy"
						maxLength={80}
						value={topic}
						onChange={(e) => setTopic(e.target.value)}
					/>
				)}
				<Input.TextArea
					aria-label={title}
					placeholder={preference ? '适用于所有角色的偏好' : '可复用的经验'}
					value={value}
					maxLength={500}
					rows={4}
					onChange={(e) => setValue(e.target.value)}
				/>
			</Modal>
		</>
	);
}
