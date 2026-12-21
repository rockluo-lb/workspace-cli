import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { updateTodo } from '../../src/application/commands/todo.js';
import { taskTodos } from '../../src/application/queries/todos.js';
import { resolveSpec } from '../../src/core/contracts/task-spec.js';
import type { ProgressState } from '../../src/core/shared/types.js';
import { readUsage, reportUsage, syncClaude } from '../../src/core/state/host-usage.js';
import { createTempDir } from '../helpers/test-env.js';

let dir: string;
beforeEach(async () => {
	dir = await createTempDir('records-');
	return async () => {
		vi.unstubAllEnvs();
		await fs.remove(dir);
	};
});
const run = 'r1';
const item = {
	id: 'gap',
	expected: 'Show empty state',
	observed: '缺少设计稿',
	disposition: '确认交互',
	dev: 'business:email',
	priority: 'blocking' as const,
};
const spec = resolveSpec({ objective: 'Edit', deviations: [item] });
const completion = { by: 'host' as const, at: '2026-01-01T00:00:00Z', note: '已按确认的设计完成验证' };
it('keeps ownership and priority while newer reports replace earlier observations', async () => {
	const report = { id: item.id, expected: item.expected, observed: 'new', disposition: 'pending' };
	const todos = await taskTodos(
		dir,
		run,
		spec,
		[
			{ at: '02', stage: 'verify', item: report },
			{ at: '01', stage: 'coding', item },
		],
		false
	);
	expect(todos).toMatchObject([{ ...report, dev: item.dev, priority: 'blocking', stage: 'verify' }]);
});
it('archives, rejects duplicate completion, reopens and isolates revised and historical TODOs', async () => {
	const list = (hasArchive = true) => taskTodos(dir, run, spec, [], hasArchive);
	const open = await list(false);
	const token = open[0]!.token;
	expect(open[0]?.kind).toBe('design-gap');
	await updateTodo(dir, run, open, token, completion);
	const done = await list();
	expect(done[0]?.completion).toEqual(completion);
	await expect(updateTodo(dir, run, done, token, completion)).rejects.toMatchObject({ code: 'PLAN_INVALID' });
	const changed = await taskTodos(dir, run, { ...spec, deviations: [{ ...item, priority: 'advisory' }] }, [], true);
	expect(changed[0]?.completion).toBeUndefined();
	expect(changed[1]).toMatchObject({ token, historical: true, completion });
	await expect(updateTodo(dir, run, changed, token, undefined)).rejects.toThrow();
	expect((await taskTodos(dir, 'r2', spec, [], true))[0]?.completion).toBeUndefined();
	await updateTodo(dir, run, done, token, undefined);
	expect(await list()).toEqual(open);
});
it('recognizes advisory design notes once and ignores unrelated requirements', async () => {
	const notes = resolveSpec({
		objective: 'Edit',
		expectedBehavior: ['Missing Figma', 'Save', '实现偏差：加载状态'],
		openQuestions: [{ question: '暂无设计稿', severity: 'advisory' }],
	});
	expect(await taskTodos(dir, run, notes, [], false)).toMatchObject([
		{ kind: 'design-gap', priority: 'important' },
		{ kind: 'implementation' },
	]);
	expect(await taskTodos(dir, null, notes, [], true)).toEqual([]);
});
it('counts calls per event, never replays retries and rejects non-identifiers', async () => {
	const tool = { kind: 'tool' as const, name: 'Read' };
	await reportUsage(dir, run, 'one', [tool, tool]);
	await reportUsage(dir, run, 'one', [tool, tool]);
	expect(await reportUsage(dir, run, 'two', [tool])).toEqual([{ ...tool, count: 3, source: 'host' }]);
	await expect(readUsage(dir, 'another')).rejects.toThrow(/different run/);
	await expect(reportUsage(dir, run, 'event', [{ ...tool, name: '/tmp/file' }])).rejects.toMatchObject({
		code: 'PLAN_INVALID',
	});
});
it('syncs only main-session names, including lines completed later, without retaining inputs', async () => {
	const sessionId = randomUUID(),
		timestamp = '2026-01-01T00:00:00Z';
	vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
	vi.stubEnv('CLAUDE_CODE_SESSION_ID', sessionId);
	vi.stubEnv('VIBE_CLAUDE_USAGE', '1');
	const p: ProgressState = {
		jiraKey: 'PJ-1',
		runId: run,
		targetRoot: '/repo',
		branch: 'main',
		commits: [],
		completedSteps: [],
		status: 'initialized',
		statusHistory: [{ status: 'initialized', at: timestamp }],
		portable: { runId: run, baseSha: 'base', leadSessionId: sessionId },
	};
	const file = path.join(dir, 'projects', '-repo', sessionId + '.jsonl');
	const line = (id: string, name: string, extra = {}) =>
		JSON.stringify({
			type: 'assistant',
			timestamp,
			sessionId,
			...extra,
			message: { content: [{ type: 'tool_use', id, name, input: { skill: 'vibe', text: 'private payload' } }] },
		});
	const next = line('last', 'mcp__jira__get');
	await fs.outputFile(
		file,
		[
			line('a', 'Read'),
			line('a', 'Read'),
			line('b', 'Skill'),
			line('x', 'Ignored', { isSidechain: true }),
			line('y', 'Old', { timestamp: '2025-12-01T00:00:00Z' }),
			line('z', 'Other', { sessionId: randomUUID() }),
			next.slice(0, -5),
		].join('\n')
	);
	const initial = await syncClaude(dir, p);
	expect(initial).toMatchObject([
		{ kind: 'tool', name: 'Read', count: 1 },
		{ kind: 'skill', name: 'vibe', count: 1 },
	]);
	await fs.appendFile(file, next.slice(-5) + '\n');
	const items = await syncClaude(dir, p);
	expect(items).toHaveLength(3);
	expect(items?.[2]).toMatchObject({ kind: 'mcp', name: 'mcp__jira__get', count: 1 });
	expect(await syncClaude(dir, p)).toEqual(items);
	expect(await fs.readFile(path.join(dir, 'host-usage.json'), 'utf8')).not.toContain('private payload');
	vi.stubEnv('VIBE_CLAUDE_USAGE', '0');
	expect(await syncClaude(dir, p)).toBeUndefined();
});
