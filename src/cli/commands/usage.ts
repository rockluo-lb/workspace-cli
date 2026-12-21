import type { Command } from 'commander';
import { AppError } from '../../core/shared/errors.js';
import { reportUsage, syncClaude } from '../../core/state/host-usage.js';
import { collect } from '../file-list.js';
import { printValue, type AppContext } from '../runtime.js';
import { requireTaskEntry } from '../task-entry.js';

export function registerUsageCommand(program: Command, getApp: () => Promise<AppContext>) {
	program
		.command('usage <key>')
		.description('Record actual Lead tool invocations without arguments or outputs')
		.option('--event <id>', 'Unique batch ID, reused on retry')
		.option('--skill <name>', 'Invoked skill', collect, [])
		.option('--mcp <name>', 'Invoked MCP server.tool', collect, [])
		.option('--tool <name>', 'Other invoked tool', collect, [])
		.option('--claude', 'Sync this task’s bound Claude main session')
		.action(
			async (
				key: string,
				opts: { event?: string; skill: string[]; mcp: string[]; tool: string[]; claude?: boolean }
			) => {
				const app = await getApp();
				const p = await requireTaskEntry(app, key);
				const dir = app.taskStore.taskDir(key);
				const calls = (['skill', 'mcp', 'tool'] as const).flatMap((kind) =>
					opts[kind].map((name) => ({ kind, name }))
				);
				if (!p.runId || (opts.claude ? calls.length || opts.event : !opts.event))
					throw new AppError('PLAN_INVALID', 'Use --claude or --event ID with actual tool names.');
				const items = opts.claude
					? await syncClaude(dir, p).catch(() => undefined)
					: await reportUsage(dir, p.runId, opts.event!, calls);
				if (!items)
					throw new AppError(
						'CAPABILITY_UNAVAILABLE',
						'No readable bound Claude session. Use explicit tool names with --event.'
					);
				printValue('Host Usage', { items });
			}
		);
}
