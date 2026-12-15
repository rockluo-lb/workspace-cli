import { createInterface } from 'node:readline/promises';
import type { Confirmation } from '../application/commands/decision.js';

// Treat all task content as untrusted terminal text, including bidi controls.
const line = (value: string) => JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '');
export const confirmDashboardDecision: Confirmation = async (task, action, reason, signal, acceptance) => {
	const pending = task.pendingDecision;
	const digest = acceptance ? task.revision : pending?.digest;
	if (!digest || !process.stdin.isTTY || !process.stdout.isTTY || signal.aborted) return false;
	const verbs = { 'approve': 'APPROVE', 'request-changes': 'REVISE', 'feedback': 'FEEDBACK', 'fixes': 'FIX' };
	const phrase = verbs[action] + ' ' + task.jiraKey + ' ' + digest.slice(0, 8);
	const closed = new AbortController();
	const terminal = createInterface({ input: process.stdin, output: process.stdout });
	terminal.once('close', () => closed.abort());
	terminal.once('SIGINT', () => process.emit('SIGINT'));
	try {
		process.stdout.write(
			[
				'',
				'Dashboard · ' + task.jiraKey + ' · ' + (acceptance ? line(acceptance.id) : pending?.stage),
				'Run: ' + (task.runId ?? 'legacy'),
				'Digest: ' + digest,
				...(acceptance
					? ['Criterion: ' + line(acceptance.text), ...acceptance.files.map((file) => 'File: ' + line(file))]
					: []),
				'Task: ' + line(task.title),
				'Plan: ' + line(task.plan?.summary ?? ''),
				'Reason: ' + line(reason),
			].join('\n') + '\n'
		);
		const answer = await terminal.question('Type ' + phrase + ' to confirm within 90s, or Enter to cancel: ', {
			signal: AbortSignal.any([signal, closed.signal]),
		});
		return answer === phrase;
	} catch (error) {
		if (signal.aborted || closed.signal.aborted) return false;
		throw error;
	} finally {
		terminal.close();
	}
};
