import { devOwner, devSchema } from '../../contracts/dev.js';
import { requireDecisions } from '../approval/decision.js';
import { resolveScopeFiles } from '../execution/scope-files.js';
import { repairFiles, validateAcceptanceIds } from '../portable/acceptance.js';
import { coversFile } from '../portable/repair.js';
import { AppError } from '../shared/errors.js';
import type { AddStepOptions, ExecutionPlan, PlanStep, ProgressState } from '../shared/types.js';
import { assertValidCommitMessage, commitBody } from '../shared/validation.js';
import { STEP_LABELS } from './plan-state.js';
import type { WorkflowServices } from './workflow-services.js';

async function reviewRepair(
	services: WorkflowServices,
	key: string,
	plan: ExecutionPlan,
	progress: ProgressState,
	ids: string[]
) {
	const review = await services.portable.repairReview(key);
	if (review?.role !== 'branch-review' || review.verdict !== 'fail' || new Set(ids).size !== ids.length)
		throw new AppError('PLAN_INVALID', 'Use distinct finding IDs from the current failed branch review.');
	if (
		[...plan.steps, ...(progress.fixes ?? [])].some(
			(s) =>
				s.reviewSource?.attemptId === review.attemptId &&
				s.reviewSource.findingIds.some((id) => ids.includes(id))
		)
	)
		throw new AppError('PLAN_INVALID', 'A repair already references that finding.');
	const items = ids.map((id) => {
		const item = review.findings.find((f) => f.id === id);
		const step = plan.steps.find((s) => s.id === item?.step);
		if (!item || !step || !coversFile(step, item.file))
			throw new AppError(
				'PLAN_INVALID',
				'Finding ' +
					id +
					' is stale or outside its source step. Inspect the review and specify the repair scope.'
			);
		return { item, step };
	});
	return {
		source: { attemptId: review.attemptId, findingIds: ids },
		files: items.map(({ item }) => item.file),
		acceptanceIds: [...new Set(items.flatMap(({ step }) => step.acceptanceIds ?? []))],
		description: items.map(({ item }) => item.id + ' · ' + item.problem + ' → ' + item.suggestedChange).join('\n'),
	};
}

function repairAcceptance(
	plan: ExecutionPlan,
	progress: ProgressState,
	stepId: number,
	expectedFiles: string[],
	options: AddStepOptions,
	linked?: Awaited<ReturnType<typeof reviewRepair>>
) {
	const sources = plan.steps.filter(
		(s) => s.status === 'committed' && expectedFiles.some((file) => coversFile(s, file))
	);
	const inferred = new Set(sources.flatMap((s) => s.acceptanceIds ?? []));
	const acceptanceIds = linked
		? [...new Set([...linked.acceptanceIds, ...(options.acceptanceIds ?? [])])]
		: options.acceptanceIds?.length
			? [...options.acceptanceIds]
			: progress.portable && !options.replan && inferred.size === 1
				? [...inferred]
				: [];
	if (options.failedAcceptance && !acceptanceIds.includes(options.failedAcceptance))
		acceptanceIds.push(options.failedAcceptance);
	validateAcceptanceIds(acceptanceIds, plan.acceptanceCriteria ?? [], `Step ${stepId}`);

	return {
		sources,
		acceptanceIds,
		affected: options.acceptanceIds?.length || linked ? acceptanceIds : [...inferred],
	};
}

function queuedRepair(plan: ExecutionPlan, progress: ProgressState, options: AddStepOptions) {
	const pending = plan.steps.filter((item) => item.status !== 'committed');
	const open = pending[0];
	const queuing =
		progress.portable &&
		!options.replan &&
		progress.status === 'plan_approved' &&
		pending.every((item) => item.origin === 'fix' && item.status === 'pending');
	if (
		options.todoToken &&
		(pending.some((item) => item.todoToken === options.todoToken) ||
			progress.fixes?.some((f) => !f.sha && f.todoToken === options.todoToken))
	)
		throw new AppError('PLAN_INVALID', 'TODO already queued for repair.');
	if (open && !queuing) {
		throw new AppError(
			'STATE_CORRUPTED',
			`Step ${open.id} is not committed yet. Fix it inside step ${open.id} instead of adding a fix step.`
		);
	}
	return open;
}

function attachFeedback(plan: ExecutionPlan, progress: ProgressState, options: AddStepOptions, step: PlanStep) {
	const repair = options.feedback;
	if (!repair) return;
	const { id: stepId, acceptanceIds = [], expectedFiles } = step;
	const feedback = progress.acceptanceFeedback?.find((item) => item.request.requestId === repair.id);
	if (
		!feedback ||
		feedback.fix ||
		feedback.runId !== progress.portable?.runId ||
		acceptanceIds.length !== 1 ||
		acceptanceIds[0] !== feedback.acceptanceId ||
		(options.type ?? 'fix') !== 'fix' ||
		options.replan ||
		options.fromDiff
	)
		throw new AppError('PLAN_INVALID', 'Invalid acceptance feedback for this repair.');
	requireDecisions(progress, plan);
	const allowed = repairFiles(plan, feedback.acceptanceId);
	if (expectedFiles.some((file) => !allowed.includes(file)))
		throw new AppError('DIFF_OUT_OF_SCOPE', 'Repair exceeds acceptance scope.');
	feedback.fix = {
		stepId,
		request: repair.request,
		author: repair.author,
		at: new Date().toISOString(),
	};
}

export async function prepareRepairStep(
	services: WorkflowServices,
	jiraKey: string,
	plan: ExecutionPlan,
	progress: ProgressState,
	message: string,
	files: string[],
	options: AddStepOptions
) {
	const open = queuedRepair(plan, progress, options);
	const body = commitBody(message, '');
	if (!body) {
		throw new AppError('STATE_CORRUPTED', 'A new step needs a non-empty message.');
	}
	const type = options.type ?? (options.replan ? 'feat' : 'fix');
	const title = `${STEP_LABELS[type]}: ${body}`;
	const commitMessage = `${type}(${jiraKey}): ${body}`;
	assertValidCommitMessage(commitMessage, services.deps.config.jira.allowedPrefixes);
	const linked = options.findingIds?.length
		? await reviewRepair(services, jiraKey, plan, progress, options.findingIds)
		: undefined;
	const expectedFiles = await resolveScopeFiles(services.deps.rootDir, [
		...(linked?.files ?? []),
		...files,
		...(options.fromDiff ? await services.deps.gitService.getDiffFiles() : []),
	]);
	if (expectedFiles.length === 0) {
		throw new AppError('PLAN_INVALID', 'Pass at least one --file or --files-from.');
	}
	const stepId = Math.max(0, ...plan.steps.map((item) => item.id)) + 1;
	const { sources, acceptanceIds, affected } = repairAcceptance(
		plan,
		progress,
		stepId,
		expectedFiles,
		options,
		linked
	);
	const owners = new Set(sources.map(devOwner));
	const owner = options.dev ?? (!options.replan && owners.size === 1 ? [...owners][0] : undefined);
	const step: PlanStep = {
		...(owner && { dev: devSchema.parse(owner) }),
		...(options.todoToken && { todoToken: options.todoToken, todoId: options.todoId }),
		...(linked && { reviewSource: linked.source }),
		id: stepId,
		title,
		description:
			[options.description, linked?.description].filter(Boolean).join('\n') ||
			(progress.lastError && type === 'fix' ? `Fix after failure: ${progress.lastError}` : title),
		expectedFiles,
		verifyCommands: services.deps.config.verify.stepCommands,
		commitMessage,
		status: 'pending',
		origin: options.replan ? 'extend' : 'fix',
		...(acceptanceIds.length > 0 && { acceptanceIds }),
	};
	attachFeedback(plan, progress, options, step);
	return { open, step, affected };
}
