import { verify } from 'node:crypto';
import { z } from 'zod';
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
	approvals?: Array<{ value: Approval; at: string; signature?: string; request?: DecisionRequest }>;
}

function authenticate(progress: ProgressState, value: Approval, signature?: string) {
	const strict = progress.portable?.strict;
	if (
		strict &&
		(!signature ||
			!verify(null, Buffer.from(JSON.stringify(value)), strict.hostPublicKey, Buffer.from(signature, 'base64')))
	)
		throw new AppError('PLAN_NOT_APPROVED', 'A valid host signature for this human decision is required');
}

// In-scope repairs and check commands still invalidate technical receipts.
function architectureVersion(plan: ExecutionPlan) {
	const initial = plan.steps.filter((step) => step.origin !== 'fix' && step.origin !== 'tweak');
	const scope = new Set(initial.flatMap((step) => step.expectedFiles));
	const steps = plan.steps
		.filter((step) => initial.includes(step) || step.expectedFiles.some((file) => !scope.has(file)))
		.map((step) => ({ ...step, expectedFiles: [...step.expectedFiles].sort(), verifyCommands: [] }));
	return planVersion({ ...plan, steps });
}

export function pendingDecision(progress: ProgressState, plan: ExecutionPlan | null) {
	if (progress.status === 'aborted') return;
	const key = progress.jiraKey;
	const state = progress.human;
	if (state?.blocked?.length)
		return {
			action: 'clarify' as const,
			stage: 'requirement' as const,
			reasons: state.blocked,
			nextAction: `Resolve blockers in the spec and run vibe plan ${key} --from <plan.json>`,
		};
	const change = state?.changes?.at(-1);
	if (change && !change.revisedAt)
		return {
			action: 'revise' as const,
			stage: change.stage,
			reasons: [change.reason],
			nextAction: 'Revise the plan and run vibe plan ' + key + ' --from <plan.json>',
		};
	if (!plan) return;
	const signals = progress.classification?.signals ?? [];
	const requirements = [
		...(change?.stage === 'requirement' ? [change.reason] : []),
		...(state?.resolved ?? []),
		...(progress.sensitiveRequirements ?? []),
		...(plan.requirementRevisions ?? []).map((r) => r.decision),
		...(plan.decisions ?? []).filter((d) => d.source === 'user').map((d) => d.question + ' ' + d.answer),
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
		plan.requirementRevisions,
	];
	for (const [stage, reasons] of [
		['requirement', requirements],
		['architecture', architecture],
	] as const) {
		if (!reasons.length) continue;
		const digest = hash(
			JSON.stringify([stage, inputs, reasons, stage === 'architecture' ? architectureVersion(plan) : undefined])
		);
		const existing = state?.approvals
			?.slice()
			.reverse()
			.find((a) => a.value.stage === stage);
		if (existing?.value.digest === digest && existing.value.jiraKey === key) {
			authenticate(progress, receipt.parse(existing.value), existing.signature);
			continue;
		}
		return { stage, reasons, digest, nextAction: `vibe decision ${key}` };
	}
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
	signature?: string,
	request?: DecisionRequest
) {
	const value = receipt.parse(input);
	const progress = await store.loadProgress(key);
	if (!progress) throw new Error('Task not found');
	const pending = pendingDecision(progress, await store.loadPlan(key));
	if (!pending?.digest || value.jiraKey !== key || value.stage !== pending.stage || value.digest !== pending.digest)
		throw new Error('Missing or stale human decision request');
	authenticate(progress, value, signature);
	const approvals = [
		...(progress.human?.approvals ?? []),
		{ value, at: new Date().toISOString(), signature, ...(request && { request }) },
	];
	await store.saveProgress(key, { ...progress, human: { ...progress.human, approvals } });
}
