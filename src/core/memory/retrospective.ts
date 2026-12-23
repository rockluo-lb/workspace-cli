import type { RoleResult } from '../contracts/role-result-schema.js';
import { reviewHistory } from '../portable/review-history.js';
import type { ExecutionPlan, LessonRecord, ProgressState } from '../shared/types.js';
import { lessonScope, mergeLessons, type LessonCandidate } from './lessons.js';

export function findingCandidates(
	results: RoleResult[],
	scope: string,
	plan?: ExecutionPlan,
	verified?: RoleResult
): LessonCandidate[] {
	const reviews = results.filter((r) => r.role === 'branch-review' || r.role === 'plan-review');
	const resolved = new Set<string>();
	const checks = verified?.role === 'verify' && verified.verdict === 'pass' ? verified.acceptance : undefined;
	if (verified && checks?.length) {
		const branch = reviews
			.filter((r) => r.role === 'branch-review' && r.runId === verified.runId && r.jiraKey === verified.jiraKey)
			.reverse();
		for (const entry of reviewHistory(branch)) {
			if (!entry.resolvedIn || !entry.finding.id) continue;
			for (const n of entry.rounds) {
				resolved.add(JSON.stringify([branch[n - 1]?.attemptId, entry.finding.id]));
			}
		}
	}
	return reviews.flatMap((r) => {
		return r.findings.map((f, position) => {
			const step = 'step' in f ? plan?.steps.find((s) => s.id === f.step) : undefined;
			const ids = step?.acceptanceIds ?? [];
			const passed =
				r.role === 'branch-review' &&
				verified?.runId === r.runId &&
				verified.jiraKey === r.jiraKey &&
				resolved.has(JSON.stringify([r.attemptId, f.id])) &&
				ids.length &&
				ids.every((id) => checks?.some((c) => c.id === id && c.status === 'passed' && c.evidence?.length));
			return {
				kind: 'finding' as const,
				scope,
				text: f.problem,
				source: r.jiraKey + ' ' + r.role + ' ' + r.attemptId + ' #' + (f.id ?? position + 1),
				suggestion: f.suggestedChange,
				...('file' in f && typeof f.file === 'string' ? { file: f.file } : {}),
				...(passed && verified ? { verifiedBy: verified.attemptId + ' ' + ids.join(',') } : {}),
			};
		});
	});
}

export function corrections(lessons: LessonRecord[], scope: string, key: string) {
	return lessons.flatMap((lesson) => {
		if (lesson.kind !== 'finding' || lesson.status === 'rejected' || lessonScope(lesson) !== scope) return [];
		const tasks = [...new Set(lesson.evidence.map((e) => e.jiraKey))];
		if (tasks.length < 2 || !tasks.includes(key)) return [];
		const suggestion = lesson.evidence.find((e) => e.jiraKey === key)?.suggestion;
		return [{ problem: lesson.text, tasks, suggestion, sources: lesson.evidence.map((e) => e.source) }];
	});
}

export function retrospective(
	progress: ProgressState,
	plan: ExecutionPlan,
	results: RoleResult[],
	lessons: LessonRecord[],
	scope: string
) {
	const key = progress.jiraKey;
	const current = results.filter((r) => r.jiraKey === key && r.runId === progress.portable?.runId);
	const candidates = findingCandidates(current, scope);
	const suggestions = corrections(mergeLessons(lessons, key, candidates).lessons, scope, key).filter((item) =>
		candidates.some((c) => item.sources.includes(c.source))
	);
	const history = progress.statusHistory ?? [];
	const counts = {
		planChecks: progress.reviewIteration ?? 0,
		planReviews: current.filter((r) => r.role === 'plan-review').length,
		branchReviews: current.filter((r) => r.role === 'branch-review').length,
		findings: candidates.length,
		repairSteps: plan.steps.filter((s) => s.origin === 'fix').length,
		scopeExtensions: plan.steps.filter((s) => s.origin === 'extend').length,
		failedVerifications: history.filter((x, i) => x.status === 'failed' && history[i - 1]?.status === 'verifying')
			.length,
		blockedAttempts: current.filter((r) => r.verdict === 'blocked').length,
	};
	const blockers = current.flatMap((r) => {
		const reasons =
			r.role === 'verify'
				? (r.acceptance ?? []).flatMap((a) => (a.status === 'blocked' ? [a.id + ' ' + a.reason] : []))
				: [];
		return r.verdict === 'blocked'
			? [r.role + ' ' + r.attemptId + ' — ' + ([...r.openQuestions, ...reasons].join(', ') || r.reportPath)]
			: [];
	});
	const report =
		[
			'# Retrospective · ' + key,
			'',
			[progress.status, progress.classification?.profile, progress.lastError].filter(Boolean).join(' · '),
			'',
			...Object.entries(counts).map(([name, count]) => '- ' + name + ' = ' + count),
			'',
			'## Blocked attempts',
			'',
			...blockers.map((x) => '- ' + x),
			'',
			'## Review findings',
			'',
			...candidates.map((c) => '- ' + c.source + ' — ' + c.text + ' → ' + c.suggestion),
			'',
			'## Recurring issues for human review',
			'',
			...suggestions.map((s) =>
				[
					'### ' + s.problem,
					s.tasks.join(', '),
					s.suggestion,
					'Check whether a module boundary, type or automated check can prevent this. Replay the original failures before adopting a rule.',
					...s.sources.map((x) => '- ' + x),
				].join('\n')
			),
		].join('\n') + '\n';
	return { counts, blockers, suggestions, report };
}
