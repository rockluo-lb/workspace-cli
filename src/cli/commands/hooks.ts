import type { Command } from 'commander';
import { realpath } from 'node:fs/promises';
import { z } from 'zod';
import { resolveWorkspaceStateDir } from '../../core/shared/state-paths.js';
import { taskStatuses } from '../../core/shared/types.js';
import { JIRA_KEY_PATTERN } from '../../core/shared/validation.js';
import { FileTaskStore } from '../../core/state/task-store.js';
import { taskEntry } from '../task-entry.js';

const eventSchema = z.object({
	hook_event_name: z.enum(['SessionStart', 'Stop']),
	session_id: z.string().trim().min(1).max(256),
	cwd: z.string().min(1),
	source: z.string().optional(),
	agent_id: z.null().optional(),
	stop_hook_active: z.boolean().optional(),
});

async function readEvent() {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		size += chunk.length;
		if (size > 65536) return;
		chunks.push(chunk);
	}
	return eventSchema.parse(JSON.parse(Buffer.concat(chunks).toString()));
}

async function inspectHook(host: string) {
	if (host !== 'codex' && host !== 'claude') return 'unsupported';
	const event = await readEvent();
	const root = process.cwd();
	if (!event || (await realpath(event.cwd)) !== root) return 'unrelated';
	const store = new FileTaskStore(resolveWorkspaceStateDir(root));
	let match;
	for (const key of await store.listTaskKeys()) {
		if (!JIRA_KEY_PATTERN.test(key)) continue;
		const p = await store.loadProgress(key);
		if (!p || p.portable?.leadSessionId !== event.session_id || p.status === 'aborted') continue;
		if (match) return 'ambiguous';
		if (
			!p.runId ||
			p.runId !== p.portable.runId ||
			p.targetRoot !== root ||
			p.jiraKey !== key ||
			!taskStatuses.includes(p.status)
		)
			return 'unrelated';
		match = p;
	}
	if (!match) return 'unrelated';
	const { createQueryApp } = await import('../../core/create-app.js');
	const app = await createQueryApp(root);
	const current = await taskEntry(app, match.jiraKey);
	if (
		!current ||
		current.runId !== match.runId ||
		current.portable?.leadSessionId !== event.session_id ||
		current.targetRoot !== root ||
		current.status !== match.status
	)
		return 'changed';
	return 'matched';
}

export function registerHooksCommand(program: Command) {
	program
		.command('hooks')
		.description('Optional host lifecycle integration')
		.command('run <host>')
		.description('Read one Codex or Claude Code hook event from stdin')
		.option('--diagnose', 'Print only a diagnostic code to stderr')
		.action(async (host: string, options: { diagnose?: boolean }) => {
			// Never hold a host session open for missing stdin or slow task storage.
			const deadline = setTimeout(() => process.exit(0), 2000);
			const code = await inspectHook(host).catch(() => 'unavailable');
			clearTimeout(deadline);
			if (options.diagnose) console.error(code);
		});
}
