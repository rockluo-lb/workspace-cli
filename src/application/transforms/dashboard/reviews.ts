import type { ReviewFinding, ReviewStage } from '../../../contracts/review-history.js';
import { reviewHistory } from '../../../core/portable/review-history.js';
import type { PlanStep } from '../../../core/shared/types.js';
import type { Activity } from '../../queries/activity.js';

function singleRepair(p: Activity['p'], steps: PlanStep[], before: string, after: string, file: string) {
	if (before === after) return;
	// A local fix follows the number of committed steps recorded when it was queued.
	let parent = p.portable?.baseSha;
	for (let i = 0; i <= p.commits.length; i++) {
		for (const fix of p.fixes ?? []) {
			if (fix.afterSteps !== i || !fix.sha) continue;
			if (fix.sha === after)
				return parent === before && !fix.reviewSource && fix.expectedFiles.includes(file) ? fix.id : undefined;
			parent = fix.sha;
		}
		const commit = p.commits[i];
		if (!commit) break;
		if (commit.sha === after) {
			const step = steps.find((s) => s.id === commit.step);
			return parent === before &&
				step?.origin === 'fix' &&
				!step.reviewSource &&
				step.expectedFiles.includes(file)
				? step.id
				: undefined;
		}
		parent = commit.sha;
	}
}

export function reviewStages({
	reviews,
	attempts,
	steps,
	p,
}: Pick<Activity, 'reviews' | 'attempts' | 'steps' | 'p'>): ReviewStage[] {
	const current = new Map(attempts.map((a) => [a.id, a.current]));
	return (['plan-review', 'branch-review'] as const).map((role) => {
		const rounds: ReviewStage['rounds'] = [];
		const receipts = reviews.filter((r) => r.role === role).sort((a, b) => a.at.localeCompare(b.at));
		for (const receipt of receipts) {
			const { attemptId, at, verdict, openQuestions, unreviewed } = receipt;
			rounds.push({
				attemptId,
				at,
				verdict,
				questions: openQuestions,
				unreviewed: unreviewed ?? [],
				current: current.get(attemptId),
			});
		}
		const findings = reviewHistory(receipts).map<ReviewFinding>(({ finding, key, rounds: seen, resolvedIn }) => ({
			...finding,
			key,
			rounds: seen,
			resolvedIn,
			state: resolvedIn
				? 'resolved'
				: seen.at(-1) === rounds.length && rounds.at(-1)?.current !== false
					? 'open'
					: 'unknown',
			repairSteps: [],
			fixIds: [],
		}));
		for (const finding of findings) {
			const matches = (source: PlanStep['reviewSource']) =>
				source &&
				finding.id &&
				source.findingIds.includes(finding.id) &&
				finding.rounds.some((n) => rounds[n - 1]?.attemptId === source.attemptId);
			finding.repairSteps = steps.filter((s) => matches(s.reviewSource)).map((s) => s.id);
			finding.fixIds = (p.fixes ?? []).filter((f) => matches(f.reviewSource)).map((f) => f.id);
			if (
				role !== 'branch-review' ||
				!finding.resolvedIn ||
				!finding.file ||
				finding.repairSteps.length ||
				finding.fixIds.length
			)
				continue;
			const before = receipts[finding.resolvedIn - 2];
			const after = receipts[finding.resolvedIn - 1];
			if (!before?.headSha || !after?.headSha || after.previous !== before.attemptId || before.verdict !== 'fail')
				continue;
			const repair = singleRepair(p, steps, before.headSha, after.headSha, finding.file);
			if (repair === undefined) continue;
			if (typeof repair === 'number') finding.repairSteps.push(repair);
			else finding.fixIds.push(repair);
			finding.inferredFromReview = true;
		}
		return { role, rounds, findings };
	});
}
