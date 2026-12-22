import { useMutation } from '@tanstack/react-query';
import { Button, message, Popconfirm, type ButtonProps } from 'antd';
import type { MemoryDecision } from '../../../src/contracts/memory-decision';
import { client } from '../api/client';
import { decideMemory } from '../api/memory';

export function MemoryButton({
	decision,
	confirm,
	...props
}: ButtonProps & { decision: MemoryDecision; confirm?: string }) {
	const action = useMutation({
		mutationFn: decideMemory,
		onSuccess: () => {
			void message.success('已保存决策');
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
