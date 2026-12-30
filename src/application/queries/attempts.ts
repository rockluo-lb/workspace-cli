import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { devOwner } from '../../contracts/dev.js';
import { isActiveDispatch, type TaskAttempt } from '../../contracts/task-activity.js';
import { briefSchema, type RoleBrief } from '../../core/contracts/brief-schema.js';
import { roleResultSchema, type RoleResult } from '../../core/contracts/role-result-schema.js';
import { hash } from '../../core/portable/artifacts.js';
import { nonemptyModifiedAt } from './files.js';
import type { ReportedDeviation } from './todos.js';

const receiptSchema = z.object({ acceptedAt: z.string(), result: roleResultSchema });
type ReviewResult = Extract<RoleResult, { role: 'plan-review' | 'branch-review' }>;
export type ReviewReceipt = Pick<
	ReviewResult,
	'role' | 'attemptId' | 'verdict' | 'findings' | 'resolvedFindingIds' | 'openQuestions'
> & { at: string; previous?: string; headSha?: string; unreviewed?: string[] };
function recentActivity(files: Map<string, string>, prefix: string, dispatchedAt: string) {
	let latest: TaskAttempt['activity'];
	let since = Date.parse(dispatchedAt);
	for (const [file, fingerprint] of files) {
		if (!file.startsWith(prefix)) continue;
		const name = file.slice(prefix.length);
		const kind =
			name === 'result-draft.json'
				? 'draft'
				: name === 'latest-check.json'
					? 'checks'
					: /^screenshots\/[^/]+\.(png|jpe?g|webp)$/i.test(name)
						? 'screenshot'
						: undefined;
		const time = nonemptyModifiedAt(fingerprint);
		if (kind && time >= since && time <= Date.now()) {
			latest = { kind, at: new Date(time).toISOString() };
			since = time;
		}
	}
	return latest;
}

async function checkSources(dir: string, files: Map<string, string>, brief: RoleBrief) {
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
}
export async function attemptsFor(dir: string, files: Map<string, string>, key: string, runId: string | null) {
	const attempts: TaskAttempt[] = [];
	const reviews: ReviewReceipt[] = [];
	const deviations: ReportedDeviation[] = [];
	if (!runId) return { attempts, deviations, reviews };
	const read = async (name: string) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
	const active = files.has('active-dispatch.json')
		? z.string().parse((await read('active-dispatch.json')).attemptId)
		: undefined;

	for (const name of files.keys()) {
		const id = /^attempts\/([a-f0-9-]{36})\/brief\.json$/.exec(name)?.[1];
		if (!id) continue;
		const content = await readFile(path.join(dir, name), 'utf8');
		const raw = JSON.parse(content);
		if (raw.runId !== runId || raw.jiraKey !== key) continue;
		const brief = briefSchema.parse(raw);
		await checkSources(dir, files, brief);
		if (id !== brief.attemptId) throw Error('Invalid attempt');
		const prefix = 'attempts/' + id + '/';
		const optional = async (file: string) => (files.has(prefix + file) ? read(prefix + file) : undefined);
		const dispatch = await optional('dispatch.json');
		const dispatchedAt = dispatch?.dispatchedAt;
		const { stoppedAt, reason } = (await optional('cancelled.json')) ?? {};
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

		if (!dispatchedAt && !receipt) continue;
		if (receipt)
			for (const item of receipt.result.deviations ?? [])
				deviations.push({
					stage: brief.role,
					item: brief.role === 'coding' ? { ...item, dev: devOwner(brief.step) } : item,
					at: receipt.acceptedAt,
				});
		const notes = result ? [...result.openQuestions] : [];
		if (stoppedAt && typeof reason === 'string') notes.push(reason);
		if (receipt && result && 'findings' in result) {
			const { role, attemptId, verdict, findings, resolvedFindingIds, openQuestions } = result;
			reviews.push({
				role,
				attemptId,
				verdict,
				findings,
				resolvedFindingIds,
				openQuestions,
				at: receipt.acceptedAt,
				previous: brief.reviewContext.previousReviewAttemptId,
				headSha: result.role === 'branch-review' ? result.headSha : undefined,
				unreviewed: result.role === 'branch-review' ? result.unreviewed : undefined,
			});
			notes.push(...result.findings.map((f) => f.problem + ' → ' + f.suggestedChange));
		}
		const session = dispatch?.sessionId ?? result?.sessionId;
		const checks =
			result?.role === 'coding' ? result.checks : result?.role === 'verify' ? result.commands : undefined;
		attempts.push({
			active: active === id,
			activity: active === id ? recentActivity(files, prefix, dispatchedAt) : undefined,
			sessionRef: session ? hash(JSON.stringify([runId, session])).slice(0, 8) : undefined,
			objective:
				brief.role === 'coding'
					? brief.step.title
					: brief.role === 'verify'
						? `${brief.acceptanceCriteria.length} 项验收 · ${brief.commands.length} 项检查`
						: `核对 ${brief.steps.length} 个步骤`,
			checks: checks ? { total: checks.length, passed: checks.filter((c) => c.code === 0).length } : undefined,
			...(brief.role === 'coding' && {
				dev: devOwner(brief.step),
				step: brief.step.id,
				devAction: dispatch?.devAction,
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
	const role = attempts.find(isActiveDispatch)?.role;
	if (active && !role) throw Error('Dispatch changing');
	return {
		reviews,
		attempts: attempts.sort((a, b) => (b.dispatchedAt ?? '').localeCompare(a.dispatchedAt ?? '')),
		role,
		deviations,
	};
}
