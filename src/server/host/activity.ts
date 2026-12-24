import type { HostView } from '../../contracts/host.js';

const labels = new Map(
	Object.entries({
		commandExecution: '执行命令',
		fileChange: '修改文件',
		mcpToolCall: '调用 MCP 工具',
		dynamicToolCall: '调用工具',
		webSearch: '检索网页',
		imageView: '查看图片',
		contextCompaction: '整理上下文',
		plan: '更新计划',
		subAgentActivity: '子任务执行',
	})
);
const collaboration = new Map(
	Object.entries({
		spawnAgent: '派发子任务',
		resumeAgent: '恢复子任务',
		followupTask: '继续子任务',
		wait: '等待子任务',
		sendInput: '补充子任务要求',
		sendMessage: '发送协作消息',
		closeAgent: '结束子任务',
		interruptAgent: '停止子任务',
	})
);
const commands = new Map(
	Object.entries({
		resume: '恢复任务',
		verify: '执行验证',
		screenshot: '留存截图',
		dispatch: '派发任务',
		result: '登记结果',
		finish: '完成开发步骤',
		decision: '核对人工决策',
		show: '读取任务',
		skill: '读取工作流指引',
		pr: '准备交付',
	})
);

export function activityLog() {
	const entries = new Map<string, HostView['activity'][number]>();
	function record(raw: unknown, completed: boolean) {
		if (!raw || typeof raw !== 'object') return;
		const { id, type, tool, status, command, exitCode } = raw as Record<string, unknown>;
		if (typeof id !== 'string' || typeof type !== 'string') return;
		let label = labels.get(type);
		if (type === 'collabAgentToolCall') label = collaboration.get(String(tool)) ?? '协调子任务';
		if (type === 'commandExecution' && typeof command === 'string') {
			const name = command.match(/(?:^|[\s'"])vibe\s+([a-z-]+)/)?.[1];
			if (name) label = commands.get(name) ?? '执行 Vibe 命令';
		}
		if (!label) return;
		const previous = entries.get(id);
		if (previous && previous.status !== '运行中') return;
		entries.delete(id);
		entries.set(id, {
			label,
			at: Date.now(),
			status: !completed
				? '运行中'
				: status === 'declined'
					? '已拒绝'
					: status === 'interrupted'
						? '已停止'
						: status === 'failed' || (typeof exitCode === 'number' && exitCode !== 0)
							? '失败'
							: '已结束',
		});
		if (entries.size > 20) entries.delete(entries.keys().next().value!);
		return Array.from(entries.values()).reverse();
	}
	return { record, reset: () => entries.clear() };
}
