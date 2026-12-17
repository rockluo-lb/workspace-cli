import { lstat } from 'node:fs/promises';
import { AppError } from '../core/shared/errors.js';
import { assertValidJiraKey } from '../core/shared/validation.js';
import type { QueryContext } from './runtime.js';

export async function taskEntry(app: QueryContext, key: string) {
	assertValidJiraKey(key, app.config.jira.allowedPrefixes);
	const dir = app.taskStore.taskDir(key);
	const stat = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (!stat) return;
	if (stat.isDirectory()) {
		const [progress, issue] = await Promise.all([app.taskStore.loadProgress(key), app.taskStore.loadIssue(key)]);
		if (
			progress?.jiraKey === key &&
			progress.status &&
			issue?.key === key &&
			(!progress.targetRoot || progress.targetRoot === process.cwd())
		)
			return progress;
	}
	throw new AppError(
		'STATE_CORRUPTED',
		`${key} 的任务记录不完整或与当前项目不符。核对工作目录和 VIBE_STATE_ROOT，禁止覆盖现有记录。`
	);
}

export function startInstruction(key: string) {
	return `${key} 未初始化。宿主先取得真实需求快照，执行 vibe start ${key} --issue <issue.json>。宿主未提供会话环境变量时补充 --lead-session <session-id>。启动成功后才能推进。缺少必要输入时直接向用户提问。`;
}

export async function requireTaskEntry(app: QueryContext, key: string) {
	const progress = await taskEntry(app, key);
	if (!progress) throw new AppError('TASK_NOT_INITIALIZED', startInstruction(key));
	return progress;
}
