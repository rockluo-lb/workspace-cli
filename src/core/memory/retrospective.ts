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

export function corrections(
	lessons: LessonRecord[],
	scope: string,
	key: string,
	verified = new Map<string, string[]>()
) {
	return lessons.flatMap((lesson) => {
		if (lesson.kind !== 'finding' || lesson.status === 'rejected' || lessonScope(lesson) !== scope) return [];
		const tasks = [...new Set(lesson.evidence.map((e) => e.jiraKey))];
		if (tasks.length < 2 || !tasks.includes(key)) return [];
		const suggestion = lesson.evidence.find((e) => e.jiraKey === key)?.suggestion;
		const verifiedTasks = tasks.filter((task) => verified.get(lesson.id)?.includes(task));
		return [
			{ problem: lesson.text, tasks, verifiedTasks, suggestion, sources: lesson.evidence.map((e) => e.source) },
		];
	});
}

export function retrospective(
	progress: ProgressState,
	plan: ExecutionPlan,
	results: RoleResult[],
	lessons: LessonRecord[],
	scope: string,
	verified = new Map<string, string[]>()
) {
	const key = progress.jiraKey;
	const current = results.filter((r) => r.jiraKey === key && r.runId === progress.portable?.runId);
	const candidates = findingCandidates(current, scope);
	const suggestions = corrections(mergeLessons(lessons, key, candidates).lessons, scope, key, verified).filter(
		(item) => candidates.some((c) => item.sources.includes(c.source))
	);
	const issues = (['plan-review', 'branch-review'] as const).flatMap((role) => {
		const reviews = current
			.filter((r) => 'findings' in r)
			.filter((r) => r.role === role)
			.reverse();
		return reviewHistory(reviews).map(({ finding, resolvedIn, rounds }) => ({
			role,
			id: finding.id,
			problem: finding.problem,
			suggestion: finding.suggestedChange,
			attempts: rounds.map((n) => reviews[n - 1]!.attemptId),
			resolvedBy: resolvedIn ? reviews[resolvedIn - 1]?.attemptId : undefined,
		}));
	});
	const failedCriteria = current.flatMap((r) =>
		r.role === 'verify'
			? (r.acceptance ?? [])
					.filter((a) => a.status === 'failed')
					.map((a) => ({ attemptId: r.attemptId, id: a.id, reason: a.reason }))
			: []
	);
	const history = progress.statusHistory ?? [];
	const counts = {
		planChecks: progress.reviewIteration ?? 0,
		planReviews: current.filter((r) => r.role === 'plan-review').length,
		branchReviews: current.filter((r) => r.role === 'branch-review').length,
		findings: issues.length,
		resolvedFindings: issues.filter((i) => i.resolvedBy).length,
		failedCriteria: failedCriteria.length,
		localFixes: progress.fixes?.filter((f) => f.sha).length ?? 0,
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
		if (r.verdict !== 'blocked') return [];
		const missing = r.role === 'verify' ? (r.missingCommands ?? []) : [];
		const kind = missing.length ? '缺少验证命令' : r.openQuestions.length ? '待澄清' : '受阻原因待分析';
		const reason = [...missing, ...r.openQuestions, ...reasons].join('，') || r.reportPath;
		return [`${kind} · ${r.role} ${r.attemptId} — ${reason}`];
	});
	const report =
		[
			'# Retrospective · ' + key,
			'',
			[progress.status, progress.classification?.profile, progress.lastError].filter(Boolean).join(' · '),
			'',
			...Object.entries(counts).map(([name, count]) => '- ' + name + ' = ' + count),
			'',
			'## 流程受阻',
			'',
			...blockers.map((x) => '- ' + x),
			'',
			'## 评审问题',
			'',
			...issues.map((i) => {
				const stage = i.role === 'plan-review' ? '计划' : '实现';
				const resolution = i.resolvedBy ? '复审解决 ' + i.resolvedBy : '无解决记录';
				return `- ${stage} · ${i.id ?? '未编号'} · ${i.problem} → ${i.suggestion}（${i.attempts.join('、')}，${resolution}）`;
			}),
			'',
			'## 验收失败',
			'',
			...failedCriteria.map((a) => '- ' + a.id + ' · ' + a.attemptId + ' · ' + (a.reason ?? '原因待核实')),
			'',
			'## 跨任务复发',
			'',
			...suggestions.map((s) =>
				[
					'### ' + s.problem,
					'出现工单 ' + s.tasks.length + ' · ' + s.tasks.join('、'),
					'有验证记录的工单 ' + s.verifiedTasks.length + ' · ' + (s.verifiedTasks.join('、') || '暂无'),
					s.suggestion,
					'采用规则前，先回放原始失败场景和正常场景。',
					...s.sources.map((x) => '- ' + x),
				].join('\n')
			),
		].join('\n') + '\n';
	return { counts, blockers, issues, failedCriteria, suggestions, report };
}
