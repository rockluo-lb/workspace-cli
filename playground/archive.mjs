import { unsafeInput } from '../dist/src/core/memory/policy.js';

export function archive(key, messages) {
	if (!messages.length) throw Error('本轮没有显式记录的演练对话。');
	const lines = ['# ' + key + ' · Mock 会话摘录', '', '仅用于复盘宿主交互。历史答复不能用于新审批或业务验收。'];
	for (const { role, text } of messages) {
		if (
			!['agent', 'user'].includes(role) ||
			unsafeInput(text) ||
			/(?:https?:|file:|\/Users\/|\/home\/|\/private\/|\/tmp\/|[a-z]:\\|[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{32,})/iu.test(
				text
			)
		)
			throw Error('包含需人工检查的信息，取消导出。请另行整理安全摘录。');
		lines.push(
			'',
			role === 'agent' ? '**Agent**' : '**用户**',
			'',
			...text.split(/\r?\n/).map((line) => '    ' + line)
		);
	}
	return lines.join('\n');
}
