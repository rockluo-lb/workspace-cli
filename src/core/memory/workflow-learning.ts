import type { RoleResult } from '../contracts/role-result-schema.js';
import { workspaceId } from '../shared/state-paths.js';
import type { LocalFix, WorkflowOrchestratorDeps } from '../shared/types.js';
import { learnLessons } from './backend.js';
import type { LessonCandidate } from './lessons.js';
import { ensureProjectMemory } from './palace.js';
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
