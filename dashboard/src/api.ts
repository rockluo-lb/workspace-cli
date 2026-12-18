import { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
	detailSchema,
	overviewSchema,
	type DecisionAction,
	type Summary,
	type Task,
} from '../../src/contracts/dashboard';
import { learningSchema } from '../../src/contracts/learning';
import { palaceSchema } from '../../src/contracts/palace';
import { preferencesSchema } from '../../src/contracts/preferences';
import { recallResult, type RecallRequest } from '../../src/contracts/recall';
import { skillDirectory, skillDocument, type SkillChange } from '../../src/contracts/user-skills';

export const client = new QueryClient({
	defaultOptions: { queries: { retry: false, refetchInterval: 30000, refetchOnWindowFocus: true } },
});
const api = '/api/v1';
export async function login() {
	const token = location.hash.slice(1);
	if (!token) return;
	history.replaceState(null, '', location.pathname + location.search);
	await fetch(api + '/session', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ token }),
	});
}
async function request(route: string) {
	const response = await fetch(api + route);
	if (response.status === 401) throw Error('会话已失效，请重新启动 vibe dashboard 并使用新链接。');
	if (route === '/memory' && response.status === 503) throw Error((await response.json()).reason);
	if (!response.ok) throw Error('文件暂不可读、任务不存在或正在同步，请稍后重试。');
	return response;
}
export async function overview() {
	return overviewSchema.parse(await (await request('/overview')).json());
}
export async function lookup(key: string) {
	return z
		.array(z.object({ id: z.string().regex(/^[a-f0-9]{12}$/), name: z.string() }))
		.parse(await (await request('/lookup/' + encodeURIComponent(key))).json());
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

export async function deleteTask({ jiraKey, workspace, runId, revision }: Summary) {
	const { csrf } = await (await request('/csrf')).json();
	const response = await fetch(api + taskRoute(jiraKey), {
		method: 'DELETE',
		headers: { 'Content-Type': 'application/json', 'X-Vibe-CSRF': csrf },
		body: JSON.stringify({ workspace, runId, revision }),
	});
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw Error(body?.error ?? '删除未完成，请刷新后核对任务状态。');
	}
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
	body: { reason: string } | { feedbackId: string; fileIndexes: number[] }
) {
	return submit(task, 'reason' in body ? 'feedback' : 'fixes', {
		acceptanceId: item.id,
		attemptId: item.attemptId,
		...body,
	});
}
async function submit(task: Task, route: string, body: Record<string, unknown>) {
	const { csrf } = await (await request('/csrf')).json();
	const response = await fetch(api + '/tasks/' + task.jiraKey + '/' + route, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Vibe-CSRF': csrf },
		body: JSON.stringify({
			requestId: crypto.randomUUID(),
			runId: task.runId,
			revision: task.revision,
			...body,
		}),
	});
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw Error(body?.error ?? '请求未完成，请刷新后核对任务状态。');
	}
}

export async function palace() {
	return palaceSchema
		.extend({ review: preferencesSchema.optional(), insights: learningSchema.optional() })
		.parse(await (await request('/memory')).json());
}

export async function previewRecall(input: RecallRequest) {
	const response = await fetch(api + '/memory/recall', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(input),
	});
	if (!response.ok)
		throw Error(response.status === 401 ? '会话已过期，请重新启动工作台。' : '检索失败，请刷新并检查记忆库状态。');
	return recallResult.parse(await response.json());
}

export async function userSkills() {
	return skillDirectory.parse(await (await request('/memory/skills')).json());
}
export async function userSkill(name: string) {
	return skillDocument.parse(await (await request('/memory/skills/' + encodeURIComponent(name))).json());
}
export async function saveSkill(input: SkillChange) {
	const { csrf } = await (await request('/csrf')).json();
	const response = await fetch(api + '/memory/skills', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Vibe-CSRF': csrf },
		body: JSON.stringify(input),
	});
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw Error(body?.error ?? '操作失败，请刷新后重试。');
	}
}

export async function linkedSkill(id: string, key: string) {
	return (await request('/memory/skills/links/' + id + '/' + key)).text();
}
