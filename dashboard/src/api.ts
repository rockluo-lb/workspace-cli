import { QueryClient } from '@tanstack/react-query';
import { detailSchema, overviewSchema, type DecisionAction, type Task } from '../../src/contracts/dashboard';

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
	if (!response.ok) throw Error('文件暂不可读、任务不存在或正在同步，请稍后重试。');
	return response;
}
export async function overview() {
	return overviewSchema.parse(await (await request('/overview')).json());
}
export async function detail(key: string) {
	return detailSchema.parse(await (await request('/tasks/' + encodeURIComponent(key))).json());
}
export function artifactUrl(key: string, id: string) {
	return api + '/tasks/' + key + '/artifacts/' + id;
}
export async function report(key: string, id: string) {
	return (await request('/tasks/' + key + '/artifacts/' + id)).text();
}

export async function submitDecision(task: Task, action: DecisionAction, reason: string) {
	const { csrf } = await (await request('/csrf')).json();
	const response = await fetch(api + '/tasks/' + task.jiraKey + '/decisions/' + action, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Vibe-CSRF': csrf },
		body: JSON.stringify({
			requestId: crypto.randomUUID(),
			runId: task.runId,
			revision: task.revision,
			digest: task.pendingDecision?.digest,
			reason,
		}),
	});
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw Error(body?.error ?? '请求未完成，请刷新后核对决策状态。');
	}
}
