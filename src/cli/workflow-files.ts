import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import { AppError } from '../core/shared/errors.js';
import type { QueryContext } from './runtime.js';

export function draftPaths(app: QueryContext, key: string) {
	const dir = app.taskStore.taskDir(key);
	return {
		planDraftPath: path.join(dir, 'plan-draft.json'),
		amendmentPath: path.join(dir, 'amendment.json'),
		materialPath: path.join(dir, 'materials.json'),
	};
}

export function intakePath(app: QueryContext, key: string) {
	return path.join(app.stateRoot, 'intake', key, 'issue.json');
}

// The CLI owns the destination. Never follow a host file, a link or another attempt's draft.
export async function workflowInput(app: QueryContext, expected: string, source: string) {
	if (source !== '-' && (!path.isAbsolute(source) || path.resolve(source) !== expected))
		throw new AppError(
			'STATE_ROOT_INVALID',
			'Use the assigned JSON path ' + expected + ' or pipe JSON with "-" instead of a host-specific file.'
		);
	const relative = path.relative(app.stateRoot, expected);
	if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Invalid workflow input path');
	let dir = app.stateRoot;
	if (!(await lstat(dir)).isDirectory()) throw Error('Expected a local Vibe workspace');
	for (const part of path.dirname(relative).split(path.sep)) {
		dir = path.join(dir, part);
		if (source === '-')
			await mkdir(dir, { mode: 0o700 }).catch((err: NodeJS.ErrnoException) => {
				if (err.code !== 'EEXIST') throw err;
			});
		if (!(await lstat(dir)).isDirectory()) throw Error('Expected a local Vibe directory: ' + dir);
	}
	const stat = await lstat(expected).catch((err: NodeJS.ErrnoException) => {
		if (err.code !== 'ENOENT') throw err;
	});
	if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('Expected a regular unlinked draft: ' + expected);
	if (source === '-') {
		if (process.stdin.isTTY) throw Error('Pipe JSON on standard input or write ' + expected);
		const data = await buffer(process.stdin);
		if (!data.length) throw Error('Missing JSON input for ' + expected);
		const temp = expected + '.' + randomUUID();
		await writeFile(temp, data, { flag: 'wx', mode: 0o600 });
		try {
			await rename(temp, expected);
		} finally {
			await unlink(temp).catch(() => undefined);
		}
	} else if (!stat) throw Error('Write the draft first: ' + expected);
	return expected;
}
