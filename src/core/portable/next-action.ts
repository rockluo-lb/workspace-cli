import { AppError } from '../shared/errors.js';
import type { BriefRole, DevSession, ExecutionPlan, PlanStep, ProgressState, ResumeResult } from '../shared/types.js';

export type NextAction = Pick<
	ResumeResult,
	'nextAction' | 'actionKind' | 'devSession' | 'worker' | 'questions' | 'blocker'
>;
export type WorkerRole = Exclude<BriefRole, 'lead'>;
interface Evidence {
	check(role: WorkerRole, step?: number): Promise<void>;
	failure(
		role: WorkerRole,
		step?: number
	): Promise<
		| {
				findingIds?: string[];
				verifier?: string;
				reason?: string;
				blocked: boolean;
				questions: string[];
				evidence: string;
		  }
		| undefined
	>;
	takeover(): Promise<{ dir: string; id: string; step: Pick<PlanStep, 'id'>; questions?: string[] } | undefined>;
	devSession(step: PlanStep): Promise<DevSession>;
}

export function dispatchAction(
	key: string,
	...[actionKind, stepId]: ['coding', number] | ['plan-review' | 'branch-review' | 'verify']
) {
	const step = actionKind === 'coding' ? ` --step ${stepId}` : '';
	return {
		actionKind,
		nextAction: `vibe dispatch ${key} --role ${actionKind}${step} --session <worker-id>`,
	} as const;
}

export function canStartCoding(progress: ProgressState, plan: ExecutionPlan, stepId: number | undefined) {
	if (progress.status === 'plan_approved' || progress.status === 'coding') return true;
	return (
		progress.status === 'failed' &&
		progress.currentStep === stepId &&
		plan.steps.some((step) => step.id === stepId && step.status === 'failed')
	);
}

export function waitAction(key: string, session: string, role: BriefRole): NextAction {
	const command = role === 'coding' ? 'finish' : 'result';
	return {
		actionKind: 'wait',
		nextAction: `Wait for ${session}, then save the exact returned JSON at resultDraftPath and run vibe ${command} ${key} --from <resultDraftPath>. Only after confirming a lost worker has stopped, use vibe dispatch-cancel ${key} --stopped`,
	};
}

async function failureAction(
	key: string,
	source: Evidence,
	role: WorkerRole,
	step?: number
): Promise<NextAction | undefined> {
	const failed = await source.failure(role, step);
	if (!failed) return;
	const { blocked, questions, evidence, verifier } = failed;
	const blocker = failed.reason ?? questions[0] ?? (blocked ? '当前角色受阻' : '当前阶段未通过');
	if (verifier && role === 'verify' && blocked) {
		const prompt = questions.length
			? 'Ask the user in Simplified Chinese: ' + questions.join(' / ')
			: 'Resolve the blocker in ' + evidence;
		return {
			blocker,
			questions,
			actionKind: questions.length ? 'ask' : 'retry',
			worker: { owner: 'verify', action: 'RESUME', sessionId: verifier },
			nextAction:
				prompt +
				'. Once resolved, ' +
				dispatchAction(key, 'verify').nextAction +
				'. Resume this verifier with a new brief. Use --resume-checks only for unchanged check environments.',
		};
	}
	if (questions.length)
		return {
			blocker,
			questions,
			actionKind: 'ask',
			nextAction: `Ask the user in Simplified Chinese, then resolve the blocker in ${evidence} — ${questions.join(' / ')}`,
		};
	if (blocked)
		return {
			blocker,
			actionKind: 'retry',
			nextAction: `Inspect ${evidence}. Resolve the blocker before retrying ${role}. Ask for missing input if needed.`,
		};
	if (role === 'plan-review')
		return {
			blocker,
			actionKind: 'revise',
			nextAction: `Resolve the findings in ${evidence} and resubmit vibe plan ${key} --from <plan.json>`,
		};
	if (role === 'coding')
		return {
			blocker,
			actionKind: 'recover',
			nextAction: `Inspect ${evidence} and correct the failed step before retrying.`,
		};
	const ids = failed.findingIds?.filter((id) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id));
	const links =
		role === 'branch-review' && failed.findingIds?.length
			? 'Pass --finding ID for each finding addressed by this repair.' +
				(ids?.length ? ' Open IDs: ' + ids.join(', ') + '.' : '') +
				' '
			: '';
	return {
		blocker,
		actionKind: 'fix',
		nextAction: `Inspect ${evidence} and queue vibe fix ${key} for defects. ${links}Retry only after resolving the failure.`,
	};
}

const missingPass = {
	'plan-review': 'PLAN_NOT_APPROVED',
	'coding': 'STEP_NOT_CHECKED',
	'branch-review': 'CODE_REVIEW_NOT_PASSED',
	'verify': 'TASK_NOT_VERIFIED',
} as const;

// Only a missing pass for this gate allows fallback. Preserve unexpected errors.
async function passed(source: Evidence, role: WorkerRole, step?: number) {
	try {
		await source.check(role, step);
		return true;
	} catch (error) {
		if (!(error instanceof AppError) || error.code !== missingPass[role]) throw error;
		return false;
	}
}

async function unfinished(key: string, source: Evidence, step?: PlanStep): Promise<NextAction> {
	if (step && step.status !== 'pending' && step.status !== 'failed' && (await passed(source, 'coding', step.id)))
		return { actionKind: 'commit', nextAction: `vibe commit ${key} --step ${step.id}` };
	const prior = await source.takeover();
	if (!prior)
		return {
			actionKind: 'recover',
			nextAction: `Preserve unfinished changes, inspect ownership and resolve unrelated changes before retrying vibe resume ${key}`,
		};
	const prompt = prior.questions?.length ? `Ask in Simplified Chinese: ${prior.questions.join(' / ')}. ` : '';
	const command = dispatchAction(key, 'coding', prior.step.id).nextAction;
	return {
		questions: prior.questions,
		blocker: prior.questions?.[0] ?? '存在尚未交接的修改',
		actionKind: prompt ? 'ask' : 'recover',
		nextAction: `${prompt}Preserve unfinished changes. Inspect the diff and prior evidence in ${prior.dir}. If edits belong to this step, run ${command} --takeover ${prior.id}. Ask before using ambiguous edits.`,
	};
}

// Resolve one action lazily. A pending step never reads branch or verification evidence.
export async function chooseAction(
	progress: ProgressState,
	plan: ExecutionPlan,
	clean: boolean,
	source: Evidence
): Promise<NextAction> {
	const key = progress.jiraKey;
	const open = plan.steps.filter((s) => s.status !== 'committed');
	const step = open.find((s) => s.id === progress.currentStep) ?? open[0];
	if (!clean) return unfinished(key, source, step);
	if (!(await passed(source, 'plan-review')))
		return (await failureAction(key, source, 'plan-review')) ?? dispatchAction(key, 'plan-review');
	if (step) {
		if (!canStartCoding(progress, plan, step.id))
			return { actionKind: 'review', nextAction: `Inspect the current plan and run vibe review ${key}` };
		const failed = await failureAction(key, source, 'coding', step.id);
		if (failed) return failed;
		return { ...dispatchAction(key, 'coding', step.id), devSession: await source.devSession(step) };
	}
	for (const role of ['branch-review', 'verify'] as const) {
		if (!(await passed(source, role))) return (await failureAction(key, source, role)) ?? dispatchAction(key, role);
	}
	return progress.status === 'pr_ready'
		? { actionKind: 'pr', nextAction: `vibe pr ${key}` }
		: dispatchAction(key, 'verify');
}
