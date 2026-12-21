import { pendingDecision, requireDecisions } from '../approval/decision.js';
import { resolveSpec, taskSpecSchema } from '../contracts/task-spec.js';
import { mergePlanTrace } from '../planning/plan-trace.js';
import { parsePlanAmendment } from '../planning/planner.js';
import { identifyCriteria, validateAcceptanceIds, validateAcceptancePlan } from '../portable/acceptance.js';
import { hash, planVersion, snapshot } from '../portable/artifacts.js';
import { dispatchAction } from '../portable/next-action.js';
import { findMissingScripts } from '../repo/package-scripts.js';
import { AppError } from '../shared/errors.js';
import type {
	ExecutionPlan,
	ExecutionPlanDraft,
	PlanAmendment,
	PlanResult,
	PlanStep,
	ReviewResult,
	TaskStatus,
} from '../shared/types.js';
import { renderPlanMarkdown } from '../templates/plan-template.js';
import { renderReviewReport } from '../templates/report-template.js';
import { exchangeDecisions } from './group-workflow.js';
import { savePlanReport } from './plan-state.js';
import { buildContext } from './task-context.js';
import { resumeTask } from './task-recovery.js';
import type { WorkflowServices } from './workflow-services.js';
import { requireIssue, requirePlan, requireProgress, requireRepoContext, updateTaskStatus } from './workflow-state.js';

export async function generatePlan(
	services: WorkflowServices,
	jiraKey: string,
	options?: { draft?: ExecutionPlanDraft }
): Promise<PlanResult> {
	if ((await services.deps.taskStore.loadProgress(jiraKey))?.portable) await services.portable.ensureIdle(jiraKey);
	if ((await services.deps.taskStore.loadProgress(jiraKey))?.portable && !options?.draft)
		throw new AppError(
			'PLAN_INVALID',
			'Portable tasks require an agent-authored plan: vibe plan --from <plan.json>'
		);
	const issue = await requireIssue(services, jiraKey);
	const links = (await services.deps.taskStore.loadLinks(jiraKey)) ?? [];
	let repoContext = await services.deps.taskStore.loadRepoContext(jiraKey);
	const progress = await requireProgress(services, jiraKey);
	const previousPlan = await services.deps.taskStore.loadPlan(jiraKey);
	const infraSession = options?.draft?.infraSession;
	if (
		infraSession &&
		(!progress.portable ||
			infraSession === progress.portable.leadSessionId ||
			!options?.draft?.spec?.reuse?.length ||
			(previousPlan && progress.portable.infraSession !== infraSession))
	)
		throw new AppError(
			'PLAN_INVALID',
			'Register an independent infrastructure session on the first plan with a spec.reuse checklist.'
		);
	const committed = (previousPlan?.steps ?? []).filter((step) => step.status === 'committed');
	if (committed.length > 0) {
		throw new AppError(
			'STEP_ALREADY_COMMITTED',
			`Steps ${committed.map((step) => step.id).join(', ')} of ${jiraKey} are already committed; regenerating the plan would reset them. Add more work with \`vibe fix ${jiraKey}\` or amend the plan with \`vibe plan ${jiraKey} --amend --from <file>\`.`
		);
	}

	if (!repoContext) {
		repoContext = (await buildContext(services, jiraKey)).repoContext;
	}

	const plan = options?.draft
		? services.deps.planner.fromDraft(jiraKey, issue.summary, options.draft)
		: await services.deps.planner.generate({
				classification: progress.classification,
				jiraKey,
				issue,
				links,
				repoContext,
				config: services.deps.config,
			});
	const spec = options?.draft?.spec;
	if (progress.human?.blocked?.length && !spec) requireDecisions(progress, previousPlan);
	if (spec) {
		const blockers = taskSpecSchema
			.parse(spec)
			.openQuestions.filter((q) => q.severity === 'blocking')
			.map((q) => q.question);
		if (blockers.length) {
			await services.deps.taskStore.saveProgress(jiraKey, {
				...progress,
				human: { ...progress.human, blocked: blockers },
			});
		}
	}
	plan.spec = resolveSpec(
		options?.draft?.spec ??
			previousPlan?.spec ?? {
				objective: issue.summary,
				expectedBehavior: issue.acceptanceCriteria,
			}
	);
	if (!plan.decisions?.length && previousPlan?.decisions?.length) {
		plan.decisions = previousPlan.decisions;
	}
	const methods = plan.spec.verificationMethods;
	if (methods && !progress.portable)
		throw new AppError('PLAN_INVALID', 'Verification methods require an imported issue');
	if (progress.portable) {
		plan.acceptanceCriteria = identifyCriteria(issue.acceptanceCriteria);
		if (methods) {
			validateAcceptanceIds(Object.keys(methods), plan.acceptanceCriteria, 'Verification methods');
			for (const criterion of plan.acceptanceCriteria) {
				const kinds = methods[criterion.id];
				if (!kinds) throw new AppError('PLAN_INVALID', 'Specify verification methods for ' + criterion.id);
				criterion.verificationMethods = kinds;
			}
		}
		validateAcceptancePlan(plan);
	}
	mergePlanTrace(plan, options?.draft ?? {}, previousPlan ?? undefined);
	if (options?.draft) await validatePlanCommands(services, plan.steps);

	const change = progress.human?.changes?.at(-1);
	if (change && !change.revisedAt && planVersion(plan) === change.planHash)
		throw new AppError('PLAN_INVALID', 'Revise the plan to address the requested changes before resubmitting.');
	const shared = progress.group ? await exchangeDecisions(services, jiraKey, progress.group, plan) : undefined;
	await services.deps.taskStore.savePlan(jiraKey, plan);
	const reportPath = await savePlanReport(services, jiraKey, progress, plan);
	const rebased =
		progress.status === 'initialized' ? { ...progress, status: 'context_ready' as TaskStatus } : progress;
	const nextProgress = updateTaskStatus(rebased, 'planned');
	if (infraSession && nextProgress.portable) nextProgress.portable = { ...nextProgress.portable, infraSession };
	if (change && !change.revisedAt) {
		nextProgress.human = {
			...progress.human,
			changes: [
				...(progress.human?.changes ?? []).slice(0, -1),
				{ ...change, revisedAt: new Date().toISOString() },
			],
		};
	}

	if (progress.human?.blocked?.length) {
		nextProgress.human = {
			...nextProgress.human,
			blocked: undefined,
			resolved: progress.human.blocked,
			revision: (progress.human.revision ?? 0) + 1,
		};
	}
	await services.deps.taskStore.saveProgress(jiraKey, nextProgress);
	await services.deps.taskStore.appendLog(jiraKey, 'plan.log', `Generated plan with ${plan.steps.length} steps`);

	return {
		jiraKey,
		plan,
		decision: pendingDecision(nextProgress, plan),
		reportPath,
		...(shared && {
			group: { id: shared.group.id, pushed: shared.pushed, pulled: shared.pulled },
			...(shared.conflicts.length > 0 && {
				warnings: shared.conflicts.map(
					(conflict) => `Group decision conflict, kept this repository's answer: ${conflict}`
				),
			}),
		}),
	};
}

export async function amendPlan(
	services: WorkflowServices,
	jiraKey: string,
	input: PlanAmendment
): Promise<PlanResult> {
	const amendment = parsePlanAmendment(input);
	const progress = await requireProgress(services, jiraKey);
	if (!progress.portable)
		throw new AppError('PLAN_INVALID', 'Plan amendments require a task with acceptance tracing');
	if (progress.status === 'aborted') throw new AppError('STATE_CORRUPTED', 'The task is aborted');
	await services.portable.ensureIdle(jiraKey);
	const previous = await requirePlan(services, jiraKey);
	const current = await snapshot(services.deps.rootDir, progress, previous);
	if (!current.clean) throw new AppError('GIT_DIRTY_WORKTREE', 'Amendments require a clean worktree');
	const amendmentHash = hash(JSON.stringify(amendment));
	if (previous.appliedAmendments?.includes(amendmentHash)) {
		const reportPath = await services.deps.taskStore.writeTaskFile(
			jiraKey,
			'plan.md',
			renderPlanMarkdown(previous)
		);
		return { jiraKey, plan: previous, reportPath };
	}
	const lastStep = Math.max(0, ...previous.steps.map(({ id }) => id));
	const appendedSteps = amendment.steps?.length
		? services.deps.planner.fromDraft(jiraKey, previous.summary, { steps: amendment.steps }).steps.map((step) => ({
				...step,
				id: lastStep + step.id,
				origin: 'extend' as const,
			}))
		: [];
	const plan: ExecutionPlan = {
		...previous,
		steps: [...previous.steps, ...appendedSteps],
		appliedAmendments: [...(previous.appliedAmendments ?? []), amendmentHash],
	};
	validateAcceptancePlan(plan);
	mergePlanTrace(plan, amendment, previous);

	if (
		(plan.requirementRevisions?.length ?? 0) === (previous.requirementRevisions?.length ?? 0) &&
		(plan.sharedImpacts?.length ?? 0) === (previous.sharedImpacts?.length ?? 0)
	)
		throw new AppError(
			'PLAN_INVALID',
			'The amendment must add a requirement revision or shared impact. Use vibe fix or extend for steps alone.'
		);
	await validatePlanCommands(services, appendedSteps);
	const nextProgress = updateTaskStatus(progress, 'planned');
	nextProgress.currentStep = plan.steps.find((step) => step.status !== 'committed')?.id;
	nextProgress.lastError = undefined;
	const markdown = renderPlanMarkdown(plan);
	await services.portable.archivePlan(jiraKey, progress, plan, markdown);
	// Reopen approval before publishing the amended plan so an interrupted write leaves a resumable stage.
	await services.deps.taskStore.saveProgress(jiraKey, nextProgress);
	await services.deps.taskStore.savePlan(jiraKey, plan);
	const reportPath = await services.deps.taskStore.writeTaskFile(jiraKey, 'plan.md', markdown);
	await services.deps.taskStore.appendLog(
		jiraKey,
		'plan.log',
		`Amended plan with ${appendedSteps.length} follow-up steps`
	);
	return { jiraKey, plan, reportPath, decision: pendingDecision(nextProgress, plan) };
}

async function validatePlanCommands(services: WorkflowServices, steps: PlanStep[]) {
	const missing: string[] = [];
	for (const step of steps) {
		for (const command of await findMissingScripts(services.deps.rootDir, step.verifyCommands))
			missing.push(`step ${step.id}: \`${command}\``);
	}
	if (missing.length > 0)
		throw new AppError(
			'PLAN_INVALID',
			`Plan file runs package scripts that do not exist in package.json:\n${missing.map((item) => `- ${item}`).join('\n')}`
		);
}

export async function reviewPlan(services: WorkflowServices, jiraKey: string): Promise<ReviewResult> {
	const issue = await requireIssue(services, jiraKey);
	const links = (await services.deps.taskStore.loadLinks(jiraKey)) ?? [];
	const plan = await requirePlan(services, jiraKey);
	const repoContext = await requireRepoContext(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);

	if (progress.human?.blocked?.length) requireDecisions(progress, plan);
	if (progress.portable) await services.portable.ensureIdle(jiraKey);
	const iteration = (progress.reviewIteration ?? 0) + 1;
	const review = services.deps.planReviewer.review({
		jiraKey,
		issue,
		links,
		repoContext,
		plan,
		config: services.deps.config,
		iteration,
		target: {
			rootDir: progress.targetRoot ?? services.deps.rootDir,
			sourceRoot: progress.sourceRoot,
		},
	});

	if (review.approved && progress.human?.escalation) progress.human = { ...progress.human, escalation: undefined };
	if (review.needsDecision) {
		progress.human = { ...progress.human, escalation: review.openQuestions.map((q) => q.prompt) };
	}
	const pending = pendingDecision(progress, plan);
	if (pending) {
		review.approved = false;
		review.needsDecision = true;
		review.signals.push(...pending.reasons);
	} else if (review.needsDecision) {
		review.needsDecision = false;
		review.approved = true;
		review.signals = review.signals.filter((signal) => !signal.includes('human decision required'));
		review.signals.push('Open questions accepted by human decision');
	}
	const report = renderReviewReport(review);
	if (progress.portable) {
		await services.portable.archivePlanCheck(jiraKey, progress, report);
		const reportPath = await services.deps.taskStore.writeReport(jiraKey, 'plan-check.md', report);
		await services.deps.taskStore.saveProgress(jiraKey, { ...progress, reviewIteration: iteration });
		return {
			jiraKey,
			review,
			reportPath,
			nextAction: pending?.nextAction ?? dispatchAction(jiraKey, 'plan-review').nextAction,
		};
	}
	const reportPath = await services.deps.taskStore.writeReport(jiraKey, 'review.md', report);

	const reviewing = updateTaskStatus(progress, 'reviewing');
	reviewing.reviewIteration = iteration;
	reviewing.lastUncertaintyScore = review.uncertaintyScore;
	await services.deps.taskStore.saveProgress(jiraKey, reviewing);

	if (review.approved) {
		const approved = updateTaskStatus(reviewing, 'plan_approved');
		await services.deps.taskStore.saveProgress(jiraKey, approved);
	} else {
		const backToPlanned = updateTaskStatus(reviewing, 'planned');
		await services.deps.taskStore.saveProgress(jiraKey, backToPlanned);
	}

	await services.deps.taskStore.appendLog(
		jiraKey,
		'review.log',
		`Reviewed plan (iteration ${iteration}): score=${review.uncertaintyScore}, approved=${review.approved}`
	);

	const retry = 'vibe plan ' + jiraKey + ' and vibe review ' + jiraKey;
	return {
		jiraKey,
		review,
		reportPath,
		nextAction:
			pending?.nextAction ??
			(review.approved
				? (await resumeTask(services, jiraKey)).nextAction
				: `Ask the user the ${review.openQuestions.length} open question(s), then rerun ${retry}.`),
	};
}
