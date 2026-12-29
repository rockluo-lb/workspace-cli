import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { taskEvents } from '../../../../src/server/events.js';
import { dashboardFixture } from '../helpers/fixture.js';

vi.mock('chokidar', () => ({ watch: () => watcher }));
const watcher = new EventEmitter();
Object.assign(watcher, { close: () => watcher.removeAllListeners() });

async function setup() {
	const { cwd } = await dashboardFixture();
	vi.useFakeTimers();

	const run = vi.fn(async (key: string) => (key === 'PJ-1' ? 'run1' : null));
	const events = taskEvents(cwd, run);
	onTestFinished(async () => {
		try {
			await events.close();
		} finally {
			vi.useRealTimers();
		}
	});
	function connect() {
		const client = Object.assign(new EventEmitter(), {
			writeHead: vi.fn(),
			write: vi.fn<(text: string) => boolean>(() => true),
			end: vi.fn(),
		});
		events.connect(client as unknown as ServerResponse);
		client.write.mockClear();
		return client;
	}
	const change = (name: string) => watcher.emit('all', 'change', path.join(cwd, name));
	return { connect, change, run, close: events.close };
}

it('debounces each key independently and reports a deleted task with no run', async () => {
	const { connect, change, run } = await setup();
	const client = connect();
	change('PJ-1/plan.json');
	change('other');
	change('PJ-2');
	await vi.advanceTimersByTimeAsync(200);
	change('PJ-1/progress.json');
	await vi.advanceTimersByTimeAsync(100);
	expect(run.mock.calls).toEqual([['PJ-2']]);
	await vi.advanceTimersByTimeAsync(200);
	const updates = client.write.mock.calls.map(([text]) => JSON.parse(text.split('data: ')[1]!));
	expect(updates).toMatchObject([
		{ id: 1, jiraKey: 'PJ-2', runId: null },
		{ id: 2, jiraKey: 'PJ-1', runId: 'run1' },
	]);
});

it('keeps live clients across long tasks and stops disconnected clients', async () => {
	const { connect, change } = await setup();
	const client = connect();
	const closed = connect();
	closed.emit('close');
	vi.setSystemTime(Date.now() + 24 * 3600000);
	await vi.advanceTimersByTimeAsync(15000);
	change('PJ-1');
	await vi.advanceTimersByTimeAsync(300);
	expect(closed.write).not.toHaveBeenCalled();
	expect(client.write).toHaveBeenCalledWith(': keepalive\n\n');
	expect(client.write).toHaveBeenCalledWith(expect.stringContaining('task.updated'));
	expect(client.end).not.toHaveBeenCalled();
});

it('closes clients and discards queued events on shutdown', async () => {
	const { connect, change, close } = await setup();
	const client = connect();
	change('PJ-1');
	await close();
	await vi.advanceTimersByTimeAsync(300);
	expect(client.write).not.toHaveBeenCalled();
	expect(client.end).toHaveBeenCalledOnce();
});
