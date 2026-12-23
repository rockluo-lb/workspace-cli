import { devOwner } from '../../contracts/dev.js';
import type { RoleBrief } from '../contracts/brief-schema.js';
import type { RoleResult } from '../contracts/role-result-schema.js';
import { activeRequirements } from '../planning/plan-trace.js';
import type { ExecutionPlan } from '../shared/types.js';

// A projection of this run, never an independent approval or verification record.
export function recoveryContext(plan: ExecutionPlan, results: RoleResult[], brief?: RoleBrief) {
	const owner = brief?.role === 'coding' ? devOwner(brief.step) : undefined;
	const relevant = plan.steps.filter((step) => !owner || devOwner(step) === owner);
	const previous = results.find(
		(r) => !brief || (r.role === brief.role && (r.role !== 'coding' || relevant.some((step) => step.id === r.step)))
	);
	const latestReview = results.find((r) => r.role === 'branch-review');
	const fixes =
		latestReview?.role === 'branch-review'
			? latestReview.findings.filter((f) => !owner || relevant.some((step) => step.id === f.step))
			: undefined;
	const verify = results.find((r) => r.role === 'verify');
	return {
		role: owner ?? brief?.role ?? 'lead',
		goal: plan.summary,
		decisions: plan.decisions,
		revisions: (brief ? (brief.requirementRevisions ?? []) : activeRequirements(plan.requirementRevisions)).map(
			({ id, decision, acceptanceIds, stepIds }) => ({ id, decision, acceptanceIds, stepIds })
		),
		completed: relevant.filter((s) => s.status === 'committed').map((s) => s.id),
		remaining: relevant.filter((s) => s.status !== 'committed').map(({ id, title }) => ({ id, title })),
		previous: previous && {
			attemptId: previous.attemptId,
			role: previous.role,
			verdict: previous.verdict,
		},
		lastBranchFindings: fixes?.map(({ id, problem, file }) => ({ id, problem, file })),
		lastVerification:
			!owner && verify?.role === 'verify'
				? verify.acceptance?.map(({ id, status, reason }) => ({ id, status, reason }))
				: undefined,
		notice: 'Historical results are context only. Use the current assignment and evidence for all decisions.',
	};
}
