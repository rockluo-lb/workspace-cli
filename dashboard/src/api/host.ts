import type { HostCommand, HostView } from '../../../src/contracts/host';
import { api, request } from './client';

async function post(route: string, body: unknown, binding = '') {
	const { csrf } = await (await request('/csrf')).json();
	const res = await fetch(api + '/host/' + route, {
		method: 'POST',
		referrerPolicy: 'same-origin',
		headers: { 'Content-Type': 'application/json', 'X-Vibe-CSRF': csrf, 'X-Vibe-Binding': binding },
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		const detail = await res.json().catch(() => null);
		throw Error(detail?.error ?? '连接或任务已变化，请核对最新状态。请求不会自动重发。');
	}
	return res;
}
export async function enableHost() {
	await post('enable', true);
}
export async function connect(
	key: string,
	takeover?: { runId: string; workspace: string; stopped: true }
): Promise<string> {
	return (await (await post('connect', { key, takeover })).json()).binding;
}
export function send(binding: string, { writer, version }: HostView, action: HostCommand['action']) {
	return post('input', { writer, version, action }, binding);
}

export async function stream(binding: string, signal: AbortSignal, receive: (view: HostView) => void) {
	const res = await fetch(api + '/host/events', { signal, headers: { 'X-Vibe-Binding': binding } });
	if (res.status === 401 || res.status === 403) return 'expired';
	if (!res.ok || !res.body) return 'busy';
	const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffer = '';
	while (!signal.aborted) {
		const { value, done } = await reader.read();
		if (done) return;
		buffer += value;
		const frames = buffer.split('\n\n');
		buffer = frames.pop()!;
		for (const frame of frames) if (frame.startsWith('data: ')) receive(JSON.parse(frame.slice(6)));
	}
}
