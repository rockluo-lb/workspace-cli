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
import type { MemoryDecision } from '../../src/contracts/memory-decision';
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
	if (route.startsWith('/memory') && response.status === 503) throw Error((await response.json()).reason);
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

export async function palace(workspace: string | null) {
	return palaceSchema
		.extend({
			projects: z.array(z.object({ id: z.string(), name: z.string() })),
			review: preferencesSchema.optional(),
			insights: learningSchema.optional(),
		})
		.parse(
			await (await request('/memory' + (workspace ? '?workspace=' + encodeURIComponent(workspace) : ''))).json()
		);
}

export async function previewRecall(input: RecallRequest, workspace: string) {
	const response = await fetch(api + '/memory/recall?workspace=' + encodeURIComponent(workspace), {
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
	return postMemory('skills', input);
}

export function decideMemory(input: MemoryDecision) {
	return postMemory('decisions', input);
}

async function postMemory(route: 'skills' | 'decisions', input: SkillChange | MemoryDecision) {
	const { csrf } = await (await request('/csrf')).json();
	const response = await fetch(api + '/memory/' + route, {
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
