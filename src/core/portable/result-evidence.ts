import fs from 'fs-extra';
import path from 'node:path';
import { AppError } from '../shared/errors.js';
import type { CommandResult } from '../shared/types.js';
import { sameSnapshot, type Snapshot } from './artifacts.js';

interface Checks {
	reusedFrom?: string;
	snapshot: Snapshot;
	results: CommandResult[];
}

export async function readChecks(dir: string): Promise<Checks | undefined> {
	const latest = path.join(dir, 'latest-check.json');
	if (!(await fs.pathExists(latest))) return;
	const read = async (name: string) => {
		const target = path.join(dir, name);
		const stat = await fs.lstat(target);
		if (!stat.isFile() || stat.nlink !== 1) throw new AppError('CHECKS_OUTDATED', 'Invalid check record');
		return fs.readJson(target);
	};
	const { file } = await read('latest-check.json');
	if (typeof file !== 'string' || !/^checks-[a-f0-9-]{36}\.json$/.test(file))
		throw new AppError('CHECKS_OUTDATED', 'Invalid check record');
	return read(file);
}

// Output stays in the local record. The worker must match the exact sequence and exit codes.
export function assertCurrentChecks(
	current: Snapshot,
	saved: Checks | undefined,
	reported: Pick<CommandResult, 'command' | 'code'>[]
) {
	if (
		!saved ||
		!sameSnapshot(current, saved.snapshot) ||
		saved.results.length !== reported.length ||
		saved.results.some(({ command, code }, i) => reported[i]?.command !== command || reported[i]?.code !== code)
	)
		throw new AppError('CHECKS_OUTDATED', 'Result must match current CLI-executed checks');
}

type Finding = { id?: string };
export function assertFindings(previous: Finding[], current: Finding[], resolved: string[] = []) {
	const prior = new Set(previous.map((f) => f.id));
	const open = new Set(current.map((f) => f.id));
	const closed = new Set(resolved);
	if (
		current.some((f) => !f.id) ||
		open.size !== current.length ||
		closed.size !== resolved.length ||
		resolved.some((id) => !prior.has(id) || open.has(id)) ||
		[...prior].some((id) => id && !open.has(id) && !closed.has(id))
	)
		throw new AppError(
			'INVALID_RESULT',
			'Review must identify each finding and explicitly carry forward or resolve prior open findings. Previous accepted IDs: ' +
				([...prior].join(', ') || 'none')
		);
}
