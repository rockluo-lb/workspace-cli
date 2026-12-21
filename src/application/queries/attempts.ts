import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Task } from '../../contracts/dashboard.js';
import { briefSchema } from '../../core/contracts/brief-schema.js';
import { devOwner } from '../../core/contracts/dev.js';
import { roleResultSchema } from '../../core/contracts/role-result-schema.js';
import { hash } from '../../core/portable/artifacts.js';
import type { ReportedDeviation } from './todos.js';

const receiptSchema = z.object({ acceptedAt: z.string(), result: roleResultSchema });
export async function attemptsFor(
	dir: string,
	files: Map<string, string>,
	key: string,
	runId: string | null,
	timeline: Task['timeline']
) {
	const attempts: Task['attempts'] = [];
	const deviations: ReportedDeviation[] = [];
	if (!runId) return { attempts, deviations };
	const read = async (name: string) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
	const active = files.has('active-dispatch.json')
		? z.string().parse((await read('active-dispatch.json')).attemptId)
		: undefined;
	let role: string | undefined;
	for (const name of files.keys()) {
		const id = /^attempts\/([a-f0-9-]{36})\/brief\.json$/.exec(name)?.[1];
		if (!id) continue;
		const content = await readFile(path.join(dir, name), 'utf8');
		const raw = JSON.parse(content);
		if (raw.runId !== runId || raw.jiraKey !== key) continue;
		const brief = briefSchema.parse(raw);
		for (const source of brief.contextSources) {
			const actual = await realpath(source.snapshotPath).catch((error) => {
				if (error.code === 'ENOENT') return null;
				throw error;
			});
			// Missing sources invalidate the receipt in PortableWorkflow but do not hide its history.
			if (!actual) continue;
			const relative = path.relative(dir, actual).split(path.sep).join('/');
			if (!files.has(relative)) throw Error('Source outside current task');
		}
		if (id !== brief.attemptId) throw Error('Invalid attempt');
		const prefix = 'attempts/' + id + '/';
		const optional = async (file: string) => (files.has(prefix + file) ? read(prefix + file) : undefined);
		const dispatch = await optional('dispatch.json');
		const dispatchedAt = dispatch?.dispatchedAt;
		const stoppedAt = (await optional('cancelled.json'))?.stoppedAt;
		const receipt = receiptSchema.optional().parse(await optional('receipt.json'));
		const result = receipt?.result;
		if (
			result &&
			(result.briefHash !== hash(content) ||
				result.runId !== runId ||
				result.jiraKey !== key ||
				result.attemptId !== id ||
				result.role !== brief.role)
		)
			throw Error('Invalid receipt');
		if (dispatchedAt) timeline.push({ at: dispatchedAt, label: '已派发 · ' + brief.role });
		if (stoppedAt) timeline.push({ at: stoppedAt, label: '已停止 · ' + brief.role });
		if (receipt)
			timeline.push({ at: receipt.acceptedAt, label: '收到结果 · ' + brief.role + ' · ' + result?.verdict });
		if (active === id && !receipt && !stoppedAt) role = brief.role;
		if (!dispatchedAt && !receipt) continue;
		if (receipt)
			for (const item of receipt.result.deviations ?? [])
				deviations.push({
					stage: brief.role,
					item: brief.role === 'coding' ? { ...item, dev: devOwner(brief.step) } : item,
					at: receipt.acceptedAt,
				});
		const notes = result ? [...result.openQuestions] : [];
		if (result && 'findings' in result)
			notes.push(...result.findings.map((f) => f.problem + ' → ' + f.suggestedChange));
		attempts.push({
			active: active === id,
			...(brief.role === 'coding' && {
				dev: devOwner(brief.step),
				step: brief.step.id,
				devAction: dispatch?.devAction,
				sessionRef: dispatch?.sessionId
					? hash(JSON.stringify([runId, dispatch.sessionId])).slice(0, 8)
					: undefined,
				incremental: !!dispatch?.deltaPath,
			}),
			id,
			role: brief.role,
			dispatchedAt,
			acceptedAt: receipt?.acceptedAt,
			stoppedAt,
			verdict: result?.verdict,
			notes,
		});
	}
	if (active && !role) throw Error('Dispatch changing');
	return {
		attempts: attempts.sort((a, b) => (b.dispatchedAt ?? '').localeCompare(a.dispatchedAt ?? '')),
		role,
		deviations,
	};
}
