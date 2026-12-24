import path from 'node:path';
import { z } from 'zod';
import { activeRequirements } from '../planning/plan-trace.js';
import { hash, planVersion } from '../portable/artifacts.js';
import { AppError } from '../shared/errors.js';
import type { ExecutionPlan, JiraIssueContext, ProgressState, TaskStore } from '../shared/types.js';

const sensitiveOperation = 'Financial, sensitive or irreversible operation';
export function requirementRisks(issue: JiraIssueContext, permissionChange: boolean) {
	const text = [issue.summary, issue.description, ...issue.acceptanceCriteria, ...issue.labels].join(' ');
	const risks: string[] = [];
	if (permissionChange) risks.push('Permission change');
	if (
		/资金|支付|提现|敏感数据|不可逆|永久删除|\b(payments?|withdrawals?|pii|irreversible|permanent deletion)\b/i.test(
			text
		)
	)
		risks.push(sensitiveOperation);
	if (!issue.acceptanceCriteria.length) risks.push('Missing acceptance criteria');
	return risks;
}

const receipt = z.strictObject({
	kind: z.literal('vibe-human-approval-v1'),
	stage: z.enum(['requirement', 'architecture']),
	jiraKey: z.string(),
	digest: z.string(),
	approvedBy: z.string().trim().min(1),
	reason: z.string().trim().min(1),
});
export type Approval = z.infer<typeof receipt>;
export interface DecisionRequest {
	requestId: string;
	fingerprint: string;
}
export interface DecisionState {
	changes?: Array<{
		stage: Approval['stage'];
		planHash: string;
		reason: string;
		requestedBy: string;
		at: string;
		request: DecisionRequest;
		revisedAt?: string;
	}>;
	revision?: number;
	blocked?: string[];
	resolved?: string[];
	escalation?: string[];
	approvals?: Array<{ value: Approval; at: string; request?: DecisionRequest }>;
}

// Only active behavior and scope drive consent. Full trace history still binds technical receipts.
function approvalRevisions(plan: ExecutionPlan) {
	return activeRequirements(plan.requirementRevisions).map(({ decision, source, stepIds, acceptanceIds }) => ({
		decision: decision.trim(),
		source,
		stepIds: [...stepIds].sort((a, b) => a - b),
		acceptanceIds: [...acceptanceIds].sort(),
	}));
}

// In-scope repairs and check commands still invalidate technical receipts.
function architectureVersion(plan: ExecutionPlan) {
	const initial = plan.steps.filter((step) => step.origin !== 'fix' && step.origin !== 'tweak');
	const scope = new Set(initial.flatMap((step) => step.expectedFiles));
	const patterns = [...scope].filter((file) => /[*?[\]{}]/.test(file));
	function covered(file: string) {
		if (scope.has(file)) return true;
		// Match concrete repairs only. A new pattern can widen the approved scope.
		if (/[*?[\]{}]/.test(file) || path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) return false;
		return patterns.some((pattern) => path.posix.matchesGlob(file, pattern));
	}
	const steps = plan.steps
		.filter((step) => initial.includes(step) || step.expectedFiles.some((file) => !covered(file)))
		.map((step) => ({ ...step, expectedFiles: [...step.expectedFiles].sort(), verifyCommands: [] }));
	if (!plan.requirementRevisions && !plan.appliedAmendments) return planVersion({ ...plan, steps });
	const { appliedAmendments: _history, requirementRevisions: _trace, ...scopePlan } = plan;
	return hash(JSON.stringify([planVersion({ ...scopePlan, steps }), approvalRevisions(plan)]));
}

export function pendingDecision(progress: ProgressState, plan: ExecutionPlan | null) {
	if (progress.status === 'aborted') return;
	const key = progress.jiraKey;
	const state = progress.human;
	if (state?.blocked?.length)
		return {
			action: 'clarify' as const,
			digest: undefined,
			second: undefined,
			stage: 'requirement' as const,
			reasons: state.blocked,
			nextAction: `Resolve blockers in the spec and run vibe plan ${key} --from <plan.json>`,
		};
	const change = state?.changes?.at(-1);
	if (change && !change.revisedAt)
		return {
			action: 'revise' as const,
			digest: undefined,
			second: undefined,
			stage: change.stage,
			reasons: [change.reason],
			nextAction: 'Revise the plan and run vibe plan ' + key + ' --from <plan.json>',
		};
	if (!plan) return;
	const signals = progress.classification?.signals ?? [];
	const requirements = [
		...(change?.stage === 'requirement' ? [change.reason] : []),
		...(state?.resolved ?? []).filter(
			(q) =>
				!plan.decisions?.some((d) => d.source === 'user' && d.question.trim() === q.trim() && d.answer.trim())
		),
		...(progress.sensitiveRequirements ?? []),
		...approvalRevisions(plan).map((r) => r.decision),
	];
	const architecture = [
		...(change?.stage === 'architecture' ? [change.reason] : []),
		...(progress.sensitiveRequirements ?? []).filter((reason) => reason === sensitiveOperation),
		...signals.filter((s) =>
			['permissionChange', 'crossRepository', 'sharedComponent', 'apiContractChange'].includes(s)
		),
		...(plan.sharedImpacts ?? []).map((i) => i.interface),
		...(state?.escalation ?? []),
	];
	if (progress.classification?.profile === 'complex' && !architecture.length) architecture.push('Complex delivery');
	const inputs = [
		key,
		progress.portable?.runId ?? progress.statusHistory?.[0]?.at,
		progress.targetRoot,
		progress.requirementsHash,
		state?.revision,
		plan.spec,
		plan.decisions,
		plan.requirementRevisions && approvalRevisions(plan),
	];
	const requests: { stage: Approval['stage']; reasons: string[]; digest: string; nextAction: string }[] = [];
	for (const [stage, rawReasons] of [
		['requirement', requirements],
		['architecture', architecture],
	] as const) {
		const reasons = [...new Set(rawReasons)];
		if (!reasons.length) continue;
		const architectureHash = stage === 'architecture' ? architectureVersion(plan) : undefined;
		const digest = hash(JSON.stringify([stage, inputs, reasons, architectureHash]));
		const existing = state?.approvals
			?.slice()
			.reverse()
			.find((a) => a.value.stage === stage);
		if (existing?.value.jiraKey === key && existing.value.digest === digest) {
			receipt.parse(existing.value);
			continue;
		}
		requests.push({ stage, reasons, digest, nextAction: `vibe decision ${key}` });
	}
	const [first, second] = requests;
	if (!first) return;
	const subject = second ? '需求范围及架构方案' : first.stage === 'requirement' ? '需求范围' : '架构方案';
	const approvalId = 'D-' + (second ? hash(first.digest + second.digest) : first.digest).slice(0, 12);
	const question = {
		title: `${key} · 是否同意本次${subject}？`,
		options: [`同意本次${subject}`, '需要调整', '暂停本次任务'],
	};
	return { ...first, second, subject, approvalId, question };
}

export function hostedQuestion(
	progress: ProgressState,
	plan: ExecutionPlan | null,
	threadId: string | undefined,
	original = threadId
) {
	const pending = pendingDecision(progress, plan);
	const run = progress.portable;
	if (
		!plan ||
		!pending?.digest ||
		!threadId ||
		!original ||
		run?.leadSessionId !== original ||
		!run.runId ||
		run.runId !== progress.runId ||
		plan.jiraKey !== progress.jiraKey
	)
		throw new AppError('DECISION_EXPIRED', 'Hosted decision no longer matches the current run and Lead.');
	const reply = '同意本次' + pending.subject;
	const fingerprint = hash(
		JSON.stringify([
			run.runId,
			original,
			threadId,
			progress.jiraKey,
			planVersion(plan),
			pending.digest,
			pending.second?.digest,
			reply,
		])
	);
	return {
		approvalId: pending.approvalId,
		runId: run.runId,
		question: pending.question.title,
		summary: plan.summary,
		reasons: [...pending.reasons, ...(pending.second?.reasons ?? [])],
		reply,
		fingerprint,
	};
}

export function requireDecisions(progress: ProgressState, plan: ExecutionPlan | null) {
	const pending = pendingDecision(progress, plan);
	if (pending)
		throw new AppError(
			'PLAN_NOT_APPROVED',
			`Human ${pending.stage} decision required: ${pending.reasons.join(' / ')}. ${pending.nextAction}`
		);
}

export async function recordDecision(
	store: TaskStore,
	key: string,
	input: unknown,
	request?: DecisionRequest,
	secondDigest?: string
) {
	const value = receipt.parse(input);
	const progress = await store.loadProgress(key);
	if (!progress) throw new Error('Task not found');
	if (request && progress.human?.approvals?.some((a) => a.request?.requestId === request.requestId))
		throw new AppError('DECISION_EXPIRED', 'Decision request already used.');
	const pending = pendingDecision(progress, await store.loadPlan(key));
	if (!pending?.digest || value.jiraKey !== key || value.stage !== pending.stage || value.digest !== pending.digest)
		throw new Error('Missing or stale human decision request');
	if (secondDigest !== undefined && pending.second?.digest !== secondDigest)
		throw Error('Architecture decision changed');
	const at = new Date().toISOString();
	const approvals = [
		...(progress.human?.approvals ?? []),
		{ value, at, ...(request && { request }) },
		...(secondDigest ? [{ value: { ...value, stage: 'architecture' as const, digest: secondDigest }, at }] : []),
	];
	await store.saveProgress(key, { ...progress, human: { ...progress.human, approvals } });
}
