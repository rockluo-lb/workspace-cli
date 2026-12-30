import { useMutation } from '@tanstack/react-query';
import { Button, message, Popconfirm, type ButtonProps } from 'antd';
import type { ReactNode } from 'react';
import type { MemoryDecision } from '../../../src/contracts/memory-decision';
import { client } from '../api/client';
import { decideMemory } from '../api/memory';

export function MemoryButton({
	decision,
	confirm,
	onSaved,
	...props
}: ButtonProps & { decision: MemoryDecision; confirm?: ReactNode; onSaved?: () => void }) {
	const action = useMutation({
		mutationFn: decideMemory,
		onSuccess: (result) => {
			onSaved?.();
			if (result?.warning) void message.warning(result.warning);
			else
				void message.success(
					decision.type === 'applyKnowledge' ? '已写入项目文档并关联知识，未提交 Git' : '已保存决策'
				);
		},
		onError: (error) => {
			void message.error(error.message);
		},
		onSettled: () => client.invalidateQueries({ queryKey: ['memory'] }),
	});
	const submit = () => action.mutate(decision);
	const button = <Button {...props} loading={action.isPending} onClick={confirm ? undefined : submit} />;
	return confirm ? (
		<Popconfirm title={confirm} okText="确认" cancelText="取消" onConfirm={submit}>
			{button}
		</Popconfirm>
	) : (
		button
	);
}
