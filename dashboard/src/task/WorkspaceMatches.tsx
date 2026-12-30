import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Flex, Spin } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { keySchema } from '../../../src/contracts/dashboard';
import { lookup, selectProject } from '../api/tasks';

export function WorkspaceMatches({ taskKey, current }: { taskKey: string; current?: string }) {
	const [busy, setBusy] = useState<string>();
	const [error, setError] = useState<string>();
	async function choose(workspace: string) {
		setBusy(workspace);
		try {
			await selectProject(taskKey, workspace);
			window.location.replace('/tasks/' + encodeURIComponent(taskKey));
		} catch (e) {
			setError(e instanceof Error ? e.message : '选择项目失败，请重试。');
			setBusy(undefined);
		}
	}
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
	if (current === undefined)
		return (
			<Card style={{ maxWidth: 560, margin: '10vh auto' }}>
				<Flex vertical gap={16}>
					<strong style={{ color: '#405bd6' }}>Vibe · {taskKey}</strong>
					<h1 style={{ margin: 0 }}>选择项目</h1>
					<span>多个项目包含此任务。请核对项目名称和标识，本次面板的审批和验收操作将绑定到所选项目。</span>
					{error && <Alert type="error" title={error} />}
					{!matches.length && <Alert type="warning" title="未找到可选项目，请重新启动工作台。" />}
					{matches.map(({ id, name }) => (
						<Button
							key={id}
							size="large"
							block
							loading={busy === id}
							disabled={!!busy}
							onClick={() => void choose(id)}
						>
							{name} · {id}
						</Button>
					))}
				</Flex>
			</Card>
		);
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
