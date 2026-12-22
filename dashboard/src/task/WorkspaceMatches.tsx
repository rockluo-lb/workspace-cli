import { useQuery } from '@tanstack/react-query';
import { Alert, Spin } from 'antd';
import { Link } from 'react-router';
import { keySchema } from '../../../src/contracts/dashboard';
import { lookup } from '../api/tasks';

export function WorkspaceMatches({ taskKey, current }: { taskKey: string; current: string }) {
	const enabled = keySchema.safeParse(taskKey).success;
	const q = useQuery({
		queryKey: ['lookup', taskKey],
		queryFn: () => lookup(taskKey),
		enabled,
		refetchInterval: false,
	});
	if (!enabled) return null;
	if (q.isPending) return <Spin size="small" />;
	if (q.isError) return <Alert type="warning" title={q.error.message} />;
	const matches = q.data.filter((item) => item.id !== current);
	if (!matches.length) return null;
	return (
		<Alert
			type="info"
			title={`其他项目中的 ${taskKey}（只读）`}
			description={matches.map(({ id, name }) => (
				<div key={id}>
					<Link to={`/tasks/${taskKey}?workspace=${id}`}>
						{name} · {id} →
					</Link>
				</div>
			))}
		/>
	);
}
