import { z } from 'zod';
import {
	detailSchema,
	overviewSchema,
	type DecisionAction,
	type Summary,
	type Task,
} from '../../../src/contracts/dashboard';
import { api, request } from './client';
export async function overview() {
	return overviewSchema.parse(await (await request('/overview')).json());
}
export async function lookup(key: string) {
	return z
		.array(z.object({ id: z.string().regex(/^[a-f0-9]{12}$/), name: z.string() }))
		.parse(await (await request('/lookup/' + encodeURIComponent(key))).json());
}
export async function selectProject(key: string, workspace: string) {
	const { csrf } = await (await request('/csrf')).json();
	const response = await fetch(api + '/project', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Vibe-CSRF': csrf },
		body: JSON.stringify({ key, workspace }),
	});
	if (!response.ok) throw Error('任务已变化或本次面板已选定项目，请重新启动工作台。');
}

function taskRoute(key: string, workspace?: string | null, artifact?: string) {
	const path = '/tasks/' + encodeURIComponent(key) + (artifact ? '/artifacts/' + encodeURIComponent(artifact) : '');
	return workspace ? path + '?workspace=' + encodeURIComponent(workspace) : path;
}
export async function detail(key: string, workspace?: string | null) {
	return detailSchema.parse(await (await request(taskRoute(key, workspace))).json());
}
export function artifactUrl(key: string, id: string, workspace?: string | null) {
	return api + taskRoute(key, workspace, id);
}
export async function report(key: string, id: string, workspace?: string | null) {
	return (await request(taskRoute(key, workspace, id))).text();
}

export function deleteTask({ jiraKey, workspace, runId, revision }: Summary) {
	return postTask(jiraKey, 'delete', { workspace, runId, revision });
}

export function submitTodo(task: Task, workspace: string, token: string, done: boolean) {
	return submit(task, 'todos', { workspace, token, done });
}
export function submitDecision(task: Task, action: DecisionAction, reason: string) {
	return submit(task, 'decisions/' + action, { digest: task.pendingDecision?.digest, reason });
}
export type Criterion = Task['matrix'][number];
export function submitAcceptance(
	task: Task,
	item: Criterion,
	body: { reason: string } | { feedbackId: string; failed: boolean; fileIndexes: number[] }
) {
	return submit(task, 'reason' in body ? 'feedback' : 'fixes', {
		acceptanceId: item.id,
		attemptId: item.attemptId,
		...body,
	});
}
function submit(task: Task, route: string, body: Record<string, unknown>) {
	return postTask(task.jiraKey, route, {
		requestId: crypto.randomUUID(),
		runId: task.runId,
		revision: task.revision,
		...body,
	});
}
async function postTask(key: string, route: string, body: Record<string, unknown>) {
	const { csrf } = await (await request('/csrf')).json();
	const response = await fetch(api + taskRoute(key) + '/' + route, {
		method: 'POST',
		referrerPolicy: 'same-origin',
		headers: { 'Content-Type': 'application/json', 'X-Vibe-CSRF': csrf },
		body: JSON.stringify(body),
	});
	if (response.ok) return;
	const error = await response.json().catch(() => null);
	if (error?.error) throw Error(error.error);
	if (response.status === 401) throw Error('会话已失效，请重新启动工作台并使用新链接。');
	if (response.status === 403) throw Error('请求来源或安全令牌校验失败，请使用工作台启动时提供的原始链接。');
	if (response.status === 404) throw Error('当前服务不支持此操作，请重启工作台并刷新页面。');
	throw Error('请求未完成（HTTP ' + response.status + '），请刷新后核对任务状态。');
}
