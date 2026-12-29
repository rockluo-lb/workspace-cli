import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { hash } from '../../core/portable/artifacts.js';
import type { ExecutionPlan } from '../../core/shared/types.js';
import type { Activity } from './activity.js';

export async function approvedPlan({ dir, key, runId, files, p, pending }: Activity) {
	const ref = p.human?.approvals?.at(-1)?.planRef;
	if (!pending?.digest || !runId || !ref || !/^[a-f0-9]{64}$/.test(ref)) return;
	const name = 'history/' + runId + '/plans/' + ref + '/plan.json';
	if (!files.has(name)) return;
	try {
		const plan: ExecutionPlan = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
		if (plan.jiraKey === key && hash(JSON.stringify(plan)) === ref) return plan;
	} catch {
		return;
	}
}
