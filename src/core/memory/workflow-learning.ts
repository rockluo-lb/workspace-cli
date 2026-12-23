import type { RoleResult } from '../contracts/role-result-schema.js';
import { workspaceId } from '../shared/state-paths.js';
import type { ExecutionPlan, LocalFix, ProgressState, WorkflowOrchestratorDeps } from '../shared/types.js';
import { learnLessons } from './backend.js';
import { candidatesFromTask, type LessonCandidate } from './lessons.js';
import { ensureProjectMemory } from './palace.js';
import { unsafeInput } from './policy.js';
import { findingCandidates } from './retrospective.js';

export function observations(result: RoleResult, scope: string): LessonCandidate[] {
	const source = [result.jiraKey, result.role, result.attemptId].join(' ');
	const candidates: LessonCandidate[] = (result.deviations ?? []).map((d) => ({
		kind: 'finding',
		scope,
		text: d.observed,
		suggestion: d.disposition,
		source: source + ' #' + d.id,
	}));
	if (result.role === 'verify') {
		for (const item of result.acceptance ?? []) {
			if (item.status === 'failed' && item.reason)
				candidates.push({ kind: 'finding', scope, text: item.reason, source: source + ' #' + item.id });
		}
	}
	return candidates;
}

export function repairCandidates(key: string, scope: string, fixes: LocalFix[]): LessonCandidate[] {
	return fixes.flatMap((fix) =>
		fix.sha && fix.note && fix.checks?.length && fix.checks.every((c) => c.code === 0)
			? [
					{
						kind: 'review' as const,
						scope,
						text: fix.description,
						source: [key, 'fix', fix.id, fix.sha].join(' '),
						suggestion: fix.note,
					},
				]
			: []
	);
}

export function verificationCandidates(result: RoleResult, scope: string): LessonCandidate[] {
	if (result.role !== 'verify' || result.verdict !== 'pass') return [];
	return (result.acceptance ?? []).flatMap((item) => {
		if (item.status !== 'passed' || !item.evidence?.length || !item.reusableMethod) return [];
		const { rule, ...fields } = item.reusableMethod;
		const values = Object.values(item.reusableMethod);
		if (
			unsafeInput(...values) ||
			values.some((value) => /(?:\/(?:Users|home|private|tmp)\/|[a-z]:[\\/]|https?:\/\/|~\/)/iu.test(value))
		)
			return [];
		return [
			{
				kind: 'review' as const,
				scope,
				text: rule,
				knowledge: { ...fields, category: '验证' as const },
				source: [result.jiraKey, 'verify', result.attemptId, '#' + item.id].join(' '),
			},
		];
	});
}

export async function learnDelivery(
	deps: WorkflowOrchestratorDeps,
	progress: ProgressState,
	plan: ExecutionPlan,
	results: RoleResult[],
	verified?: RoleResult
) {
	const key = progress.jiraKey;
	const root = deps.rootDir;
	const scope = workspaceId(root);
	const handoff = (await deps.taskStore.readLog(key, 'handoff.md')) ?? '';
	if (progress.portable && !(await ensureProjectMemory(root)))
		throw Error('Project memory inactive. Check vibe memory status.');
	const candidates = [
		...candidatesFromTask(key, plan, handoff, scope),
		...findingCandidates(results, scope, plan, verified),
		...results.flatMap((r) => observations(r, scope)),
		...repairCandidates(key, scope, progress.fixes ?? []),
		...(verified && verified.jiraKey === key && verified.runId === progress.portable?.runId
			? verificationCandidates(verified, scope)
			: []),
	];
	const merged = await learnLessons(root, key, candidates, !!progress.portable);
	await deps.taskStore.appendLog(key, 'learn.log', 'created=' + merged.created + ' merged=' + merged.merged);
	return merged;
}

export async function observeStage(deps: WorkflowOrchestratorDeps, key: string, event: RoleResult | LocalFix) {
	try {
		const scope = workspaceId(deps.rootDir);
		const candidates =
			'role' in event
				? [...findingCandidates([event], scope), ...observations(event, scope)]
				: repairCandidates(key, scope, [event]);
		if (!candidates.length || !(await ensureProjectMemory(deps.rootDir))) return;
		await learnLessons(deps.rootDir, key, candidates, true);
	} catch {
		await deps.taskStore
			.appendLog(key, 'learn.log', 'Automatic memory update unavailable. Retry after delivery.')
			.catch(() => undefined);
	}
}
