import { devOwner, devSchema } from '../../contracts/dev.js';
import { requireDecisions } from '../approval/decision.js';
import { resolveScopeFiles } from '../execution/scope-files.js';
import { repairFiles, validateAcceptanceIds } from '../portable/acceptance.js';
import { dispatchAction } from '../portable/next-action.js';
import { coversFile } from '../portable/repair.js';
import { findMissingScripts } from '../repo/package-scripts.js';
import { AppError } from '../shared/errors.js';
import type {
	AddStepOptions,
	ExecutionPlan,
	FixStepResult,
	PlanStep,
	ProgressState,
	ScopeStepResult,
} from '../shared/types.js';
import { assertValidCommitMessage, commitBody } from '../shared/validation.js';
import { queueLocalFix } from './local-fix.js';
import { archivePlanVersion, STEP_LABELS } from './plan-state.js';
import type { WorkflowServices } from './workflow-services.js';
import { requirePlan, requireProgress, updateTaskStatus } from './workflow-state.js';

export async function addStepScope(
	services: WorkflowServices,
	jiraKey: string,
	stepId: number,
	files: string[],
	verifyCommands: string[] = [],
	options?: { fromDiff?: boolean }
): Promise<ScopeStepResult> {
	const plan = await requirePlan(services, jiraKey);
	const progress = await services.deps.taskStore.loadProgress(jiraKey);
	if (progress?.portable) {
		await services.portable.ensureIdle(jiraKey);
		if (options?.fromDiff) throw new Error('Vibe scope requires explicit files; --from-diff is disabled');
		await services.deps.gitService.ensureCleanWorktree();
	}
	const step = plan.steps.find((item) => item.id === stepId);
	if (!step) {
		throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
	}
	if (step.status === 'committed') {
		throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
	}
	const requested = [...files, ...(options?.fromDiff ? await services.deps.gitService.getDiffFiles() : [])];
	if (requested.length === 0 && verifyCommands.length === 0) {
		throw new AppError('PLAN_INVALID', 'Pass at least one --file, --files-from or --verify.');
	}
	const missing = await findMissingScripts(services.deps.rootDir, verifyCommands);
	if (missing.length > 0) {
		throw new AppError(
			'PLAN_INVALID',
			`These check commands run package scripts that do not exist in package.json:\n${missing.map((command) => `- \`${command}\``).join('\n')}`
		);
	}
	const normalized = await resolveScopeFiles(services.deps.rootDir, requested);
	step.expectedFiles = [...new Set([...step.expectedFiles, ...normalized])].sort();
	const previousVerify = step.verifyCommands;
	if (verifyCommands.length > 0) {
		step.verifyCommands = verifyCommands;
	}
	await services.deps.taskStore.savePlan(jiraKey, plan);
	if (progress?.portable) {
		await archivePlanVersion(services, jiraKey, progress, plan);
		if (progress.status !== 'planned')
			await services.deps.taskStore.saveProgress(jiraKey, updateTaskStatus(progress, 'planned'));
	}
	if (normalized.length > 0) {
		await services.deps.taskStore.appendLog(
			jiraKey,
			`step-${stepId}.log`,
			`Added scope files for step ${stepId}: ${normalized.join(', ')}`
		);
	}
	if (verifyCommands.length > 0) {
		await services.deps.taskStore.appendLog(
			jiraKey,
			`step-${stepId}.log`,
			`Replaced check commands for step ${stepId}: [${previousVerify.join(' | ')}] -> [${verifyCommands.join(' | ')}]`
		);
	}
	return {
		jiraKey,
		stepId,
		expectedFiles: step.expectedFiles,
		verifyCommands: step.verifyCommands,
	};
}

async function reviewRepair(services: WorkflowServices, key: string, plan: ExecutionPlan, ids: string[]) {
	const review = await services.portable.repairReview(key);
	if (review?.role !== 'branch-review' || review.verdict !== 'fail' || new Set(ids).size !== ids.length)
		throw new AppError('PLAN_INVALID', 'Use distinct finding IDs from the current failed branch review.');
	if (
		plan.steps.some(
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

async function repairRoute(
	services: WorkflowServices,
	progress: ProgressState,
	plan: ExecutionPlan,
	step: PlanStep,
	affected: string[],
	options: AddStepOptions
) {
	const type = options.type ?? 'fix';
	if (!progress.portable || options.replan || options.failedAcceptance || (type !== 'fix' && type !== 'style'))
		return { local: false };
	if (!['coding', 'failed', 'verifying', 'pr_ready', 'plan_approved'].includes(progress.status))
		throw new AppError('PLAN_NOT_APPROVED', 'Resume the current plan before repairing it.');
	const failed = await services.portable.failedRepairCriteria(progress.jiraKey, progress, plan);

	const matching = failed.filter((id) => affected.includes(id));
	if (!matching.length) return { local: true };
	return { local: false, ids: [...new Set([...(step.acceptanceIds ?? []), ...matching])] };
}

export function addFixStep(
	services: WorkflowServices,
	key: string,
	message: string,
	files: string[],
	options?: AddStepOptions
): Promise<FixStepResult>;
export function addFixStep(
	services: WorkflowServices,
	key: string,
	message: string,
	files: string[],
	options: AddStepOptions,
	local: true
): Promise<FixStepResult | Awaited<ReturnType<typeof queueLocalFix>>>;
export async function addFixStep(
	services: WorkflowServices,
	jiraKey: string,
	message: string,
	files: string[],
	options: AddStepOptions = {},
	local = false
) {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	if (progress.portable) {
		await services.portable.ensureIdle(jiraKey, false, local);
		if (options.fromDiff) throw new Error('Vibe tasks require explicit files; --from-diff is disabled');
		await services.deps.gitService.ensureCleanWorktree();
	}
	if (progress.status === 'aborted') {
		throw new AppError('STATE_CORRUPTED', `Task ${jiraKey} is aborted.`);
	}
	const pending = plan.steps.filter((item) => item.status !== 'committed');
	const open = pending[0];
	const queuing =
		progress.portable &&
		!options.replan &&
		progress.status === 'plan_approved' &&
		pending.every((item) => item.origin === 'fix' && item.status === 'pending');
	if (open && options.todoToken && pending.some((item) => item.todoToken === options.todoToken))
		throw new AppError('PLAN_INVALID', 'TODO already queued for repair.');
	if (open && !queuing) {
		throw new AppError(
			'STATE_CORRUPTED',
			`Step ${open.id} is not committed yet. Fix it inside step ${open.id} instead of adding a fix step.`
		);
	}
	const body = commitBody(message, '');
	if (!body) {
		throw new AppError('STATE_CORRUPTED', 'A new step needs a non-empty message.');
	}
	const type = options.type ?? (options.replan ? 'feat' : 'fix');
	const label = STEP_LABELS[type];
	const commitMessage = `${type}(${jiraKey}): ${body}`;
	assertValidCommitMessage(commitMessage, services.deps.config.jira.allowedPrefixes);
	const linked = options.findingIds?.length
		? await reviewRepair(services, jiraKey, plan, options.findingIds)
		: undefined;
	if (
		linked &&
		progress.fixes?.some(
			(f) =>
				f.reviewSource?.attemptId === linked.source.attemptId &&
				f.reviewSource.findingIds.some((id) => linked.source.findingIds.includes(id))
		)
	)
		throw new AppError('PLAN_INVALID', 'A repair already references that finding.');
	if (options.todoToken && progress.fixes?.some((f) => !f.sha && f.todoToken === options.todoToken))
		throw new AppError('PLAN_INVALID', 'TODO already queued for repair.');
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
	const repair = options.feedback;
	if (repair) {
		const feedback = progress.acceptanceFeedback?.find((item) => item.request.requestId === repair.id);
		if (
			!feedback ||
			feedback.fix ||
			feedback.runId !== progress.portable?.runId ||
			acceptanceIds.length !== 1 ||
			acceptanceIds[0] !== feedback.acceptanceId ||
			type !== 'fix' ||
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
	const owners = new Set(sources.map(devOwner));
	const owner = options.dev ?? (!options.replan && owners.size === 1 ? [...owners][0] : undefined);
	const step: PlanStep = {
		...(owner && { dev: devSchema.parse(owner) }),
		...(options.todoToken && { todoToken: options.todoToken, todoId: options.todoId }),
		...(linked && { reviewSource: linked.source }),
		id: stepId,
		title: `${label}: ${body}`,
		description:
			[options.description, linked?.description].filter(Boolean).join('\n') ||
			(progress.lastError && type === 'fix' ? `Fix after failure: ${progress.lastError}` : `${label}: ${body}`),
		expectedFiles,
		verifyCommands: services.deps.config.verify.stepCommands,
		commitMessage,
		status: 'pending',
		origin: options.replan ? 'extend' : 'fix',
		...(acceptanceIds.length > 0 && { acceptanceIds }),
	};
	if (local && !open) {
		const route = await repairRoute(services, progress, plan, step, affected, options);
		if (route.local) return queueLocalFix(services, progress, plan, step, repair?.id);
		if (route.ids) step.acceptanceIds = route.ids;
	}
	if (progress.fixes?.some((f) => !f.sha)) throw Error('Finish pending local repairs before starting a full step.');
	const previous = { ...plan };
	plan.steps = [...plan.steps, step];
	const replan =
		options.replan || (progress.portable && !(await services.portable.canReusePlan(jiraKey, progress, plan)));
	if (open && replan)
		throw new AppError(
			'PLAN_NOT_APPROVED',
			'Queue only repairs covered by the reviewed plan. Finish pending repairs before changing scope.'
		);
	const reopened =
		progress.status === 'planned' && replan
			? { ...progress }
			: updateTaskStatus(progress, replan ? 'planned' : 'plan_approved');
	reopened.currentStep = open?.id ?? stepId;
	reopened.codeReviewIteration = 0;
	reopened.lastError = undefined;
	if (options.replan) reopened.reviewIteration = 0;
	await saveRepair(services, jiraKey, previous, plan, reopened, step);
	return {
		jiraKey,
		stepId,
		commitMessage,
		expectedFiles: step.expectedFiles,
		nextAction: progress.portable
			? (replan
					? dispatchAction(jiraKey, 'plan-review')
					: dispatchAction(jiraKey, 'coding', reopened.currentStep)
				).nextAction
			: options.replan
				? `vibe review ${jiraKey}`
				: `vibe code ${jiraKey} --step ${stepId}`,
	};
}

async function saveRepair(
	services: WorkflowServices,
	jiraKey: string,
	previous: ExecutionPlan,
	plan: ExecutionPlan,
	progress: ProgressState,
	step: PlanStep
) {
	const { taskStore } = services.deps;
	await archivePlanVersion(services, jiraKey, progress, plan);
	await taskStore.savePlan(jiraKey, plan);
	try {
		await taskStore.saveProgress(jiraKey, progress);
	} catch (error) {
		await taskStore.savePlan(jiraKey, previous);
		throw error;
	}

	try {
		await taskStore.appendLog(
			jiraKey,
			`step-${step.id}.log`,
			`Added ${step.origin === 'extend' ? 'extension' : 'follow-up'} step ${step.id}: ${step.commitMessage}; files=${step.expectedFiles.join(', ')}`
		);
	} catch {
		console.warn(`${jiraKey} 第 ${step.id} 步已保存，追加日志失败。请勿重复创建步骤。`);
	}
}
