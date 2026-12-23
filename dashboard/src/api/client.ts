import { QueryClient } from '@tanstack/react-query';

export const client = new QueryClient({
	defaultOptions: { queries: { retry: false, refetchInterval: 30000, refetchOnWindowFocus: true } },
});
export const api = '/api/v1';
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
export async function request(route: string) {
	const response = await fetch(api + route);
	if (response.status === 401) throw Error('会话已失效，请重新启动 vibe dashboard 并使用新链接。');
	if (route.startsWith('/memory') && response.status === 503) throw Error((await response.json()).reason);
	if (!response.ok) throw Error('文件暂不可读、任务不存在或正在同步，请稍后重试。');
	return response;
}
