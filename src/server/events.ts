import { watch } from 'chokidar';
import { statSync, unwatchFile, watchFile, type Stats } from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { keySchema } from '../contracts/dashboard.js';

export function taskEvents(dir: string, run: (key: string) => Promise<string | null>, expires: () => number) {
	const connections = new Set<ServerResponse>();
	const timers = new Map<string, NodeJS.Timeout>();
	let sequence = 0;
	// The CLI may create or replace the entire tasks directory after the page opens.
	let watcher: ReturnType<typeof watch> | undefined;
	function bind(initial: boolean) {
		const next = watch(dir, {
			ignoreInitial: initial,
			followSymlinks: false,
			atomic: true,
			usePolling: process.platform === 'darwin',
			interval: 250,
		});
		let warned = false;
		next.on('error', () => {
			if (!warned) process.stderr.write('Dashboard watcher unavailable. Using periodic refresh.\n');
			warned = true;
		});
		next.on('all', (_event, file) => changed(file));
		watcher = next;
	}
	function directoryChanged(now: Stats, previous: Stats) {
		if (now.ino === previous.ino && now.isDirectory() === previous.isDirectory()) return;
		void watcher?.close();
		watcher = undefined;
		if (now.isDirectory()) bind(false);
	}
	watchFile(dir, { interval: 350 }, directoryChanged);
	if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) bind(true);
	function changed(file: string) {
		const key = path.relative(dir, file).split(path.sep)[0];
		if (!key || !keySchema.safeParse(key).success) return;
		clearTimeout(timers.get(key));
		timers.set(
			key,
			setTimeout(async () => {
				timers.delete(key);
				const runId = await run(key);
				const id = ++sequence;
				const data = JSON.stringify({ id, jiraKey: key, runId, at: new Date().toISOString() });
				broadcast('id: ' + id + '\nevent: task.updated\ndata: ' + data + '\n\n');
			}, 300)
		);
	}
	function broadcast(message: string) {
		for (const client of connections) {
			if (Date.now() >= expires()) {
				connections.delete(client);
				client.end();
			} else client.write(message);
		}
	}
	const heartbeat = setInterval(() => broadcast(': keepalive\n\n'), 15000);
	return {
		connect(client: ServerResponse) {
			client.writeHead(200, {
				'Content-Type': 'text/event-stream',
				'Cache-Control': 'no-store',
				'X-Content-Type-Options': 'nosniff',
			});
			client.write(': connected\n\n');
			connections.add(client);
			client.on('close', () => connections.delete(client));
		},
		async close() {
			unwatchFile(dir, directoryChanged);
			clearInterval(heartbeat);
			for (const timer of timers.values()) clearTimeout(timer);
			for (const client of connections) client.end();
			connections.clear();
			await watcher?.close();
		},
	};
}
