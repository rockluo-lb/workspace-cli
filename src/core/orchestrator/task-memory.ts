import path from 'node:path';
import { requireDecisions } from '../approval/decision.js';
import {
	approvedForBrief,
	candidatesFromTask,
	latestHandoffByStep,
	loadLessons,
	mergeLessons,
	renderHandoff,
	saveLessons,
} from '../memory/lessons.js';
import { findingCandidates, retrospective } from '../memory/retrospective.js';
import { loadProjectRules } from '../repo/project-rules.js';
import { AppError } from '../shared/errors.js';
import { resolveStateBaseDir, workspaceId } from '../shared/state-paths.js';
import type { BriefOptions, BriefResult, HandoffResult, LearnResult, LessonRecord, PlanStep } from '../shared/types.js';
import { assertValidJiraKey } from '../shared/validation.js';
import { renderBrief } from '../templates/brief-template.js';
import type { WorkflowServices } from './workflow-services.js';
import {
	branchDiffRange,
	requireIssue,
	requirePlan,
	requireProgress,
	requireRepoContext,
	requireValue,
} from './workflow-state.js';

export async function buildBrief(
	services: WorkflowServices,
	jiraKey: string,
	options: BriefOptions
): Promise<BriefResult> {
	if ((await services.deps.taskStore.loadProgress(jiraKey))?.portable)
		return services.portable.buildBrief(jiraKey, options);
	if (options.role === 'lead' || options.role === 'verify' || options.role === 'plan-review')
		throw new AppError('CAPABILITY_UNAVAILABLE', 'Four-role briefs require a portable task started with --issue');
	const issue = await requireIssue(services, jiraKey);
	const plan = await requirePlan(services, jiraKey);
	const repoContext = await requireRepoContext(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	requireDecisions(progress, plan);
	const links = (await services.deps.taskStore.loadLinks(jiraKey)) ?? [];

	let step: PlanStep | undefined;
	if (options.role !== 'branch-review') {
		step = plan.steps.find((item) => item.id === options.stepId);
		if (!step) {
			throw new AppError(
				'STEP_NOT_FOUND',
				`The ${options.role} brief needs an existing step; got --step ${options.stepId ?? 'none'} for ${jiraKey}.`
			);
		}
	}

	const files = step ? step.expectedFiles : plan.steps.flatMap((item) => item.expectedFiles);
	const rules = await loadProjectRules(services.deps.rootDir, files);
	const diffRange = branchDiffRange(progress, progress.baseRef ?? services.deps.config.baseBranch);
	const name = step ? `step-${step.id}-${options.role}-brief.md` : `${options.role}-brief.md`;
	const contextPath = path.join(services.deps.stateRoot, 'tasks', jiraKey, 'reports', 'context.md');
	const handoffLog = (await services.deps.taskStore.readLog(jiraKey, 'handoff.md')) ?? '';
	const lessons = approvedForBrief(await loadLessons(resolveStateBaseDir()), workspaceId(services.deps.rootDir));
	const reportPath = await services.deps.taskStore.writeReport(
		jiraKey,
		name,
		renderBrief({
			role: options.role,
			issue,
			plan,
			step,
			links,
			repoContext,
			rules,
			notes: options.notes ?? [],
			handoff: renderHandoff(latestHandoffByStep(handoffLog)),
			lessons: lessons.map((lesson) => lesson.text),
			contextPath,
			diffRange,
		})
	);
	await services.deps.taskStore.appendLog(jiraKey, 'brief.log', `Built ${name}`);

	return {
		jiraKey,
		role: options.role,
		stepId: step?.id,
		reportPath,
		appliedRules: [...(rules.agentsMd ? ['AGENTS.md'] : []), ...rules.applied.map((rule) => rule.file)],
	};
}

export async function recordHandoff(
	services: WorkflowServices,
	jiraKey: string,
	stepId: number,
	text: string
): Promise<HandoffResult> {
	const plan = await requirePlan(services, jiraKey);
	if (!plan.steps.some((step) => step.id === stepId)) {
		throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
	}
	if ((await services.deps.taskStore.loadProgress(jiraKey))?.portable?.strict)
		await services.portable.requireActive(jiraKey, 'coding', stepId);
	const body = text.trim();
	if (body.length === 0) {
		throw new AppError('STATE_CORRUPTED', 'Handoff text is empty.');
	}
	const logPath = await services.deps.taskStore.appendLog(jiraKey, 'handoff.md', `## step ${stepId}\n${body}\n`);
	return { jiraKey, stepId, logPath };
}

export async function retroTask(services: WorkflowServices, jiraKey: string) {
	assertValidJiraKey(jiraKey, services.deps.config.jira.allowedPrefixes);
	const progress = requireValue(
		await services.deps.taskStore.loadProgress(jiraKey),
		'STATE_CORRUPTED',
		'Task not found'
	);
	const plan = requireValue(await services.deps.taskStore.loadPlan(jiraKey), 'PLAN_NOT_FOUND', 'Plan not found');
	const results = progress.portable ? await services.portable.runResults(jiraKey, progress.portable.runId) : [];
	const { report, ...summary } = retrospective(
		progress,
		plan,
		results,
		await loadLessons(resolveStateBaseDir()),
		workspaceId(services.deps.rootDir)
	);
	const reportPath = await services.deps.taskStore.writeReport(jiraKey, 'retro.md', report);
	return { jiraKey, reportPath, ...summary };
}

export async function learnTask(services: WorkflowServices, jiraKey: string): Promise<LearnResult> {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	if (progress.status !== 'pr_ready') {
		throw new AppError(
			'TASK_NOT_VERIFIED',
			`Task ${jiraKey} is ${progress.status}. Run \`vibe learn\` only after \`vibe verify\` has passed.`
		);
	}
	if (progress.portable) {
		await services.portable.ensureIdle(jiraKey);
		await services.portable.requirePass(jiraKey, 'verify');
	}
	const handoffLog = (await services.deps.taskStore.readLog(jiraKey, 'handoff.md')) ?? '';
	const merged = mergeLessons(await loadLessons(resolveStateBaseDir()), jiraKey, [
		...candidatesFromTask(jiraKey, plan, handoffLog, workspaceId(services.deps.rootDir)),
		...findingCandidates(
			progress.portable ? await services.portable.runResults(jiraKey, progress.portable.runId) : [],
			workspaceId(services.deps.rootDir)
		),
	]);
	await saveLessons(resolveStateBaseDir(), merged.lessons);
	await services.deps.taskStore.appendLog(jiraKey, 'learn.log', `created=${merged.created} merged=${merged.merged}`);
	return {
		jiraKey,
		created: merged.created,
		merged: merged.merged,
		pending: merged.lessons.filter((lesson) => lesson.status === 'pending'),
	};
}

export async function listLessons(): Promise<LessonRecord[]> {
	return loadLessons(resolveStateBaseDir());
}

export async function setLessonStatus(id: string, status: 'approved' | 'rejected'): Promise<LessonRecord> {
	const lessons = await loadLessons(resolveStateBaseDir());
	const lesson = lessons.find((item) => item.id === id);
	if (!lesson) {
		throw new AppError('STATE_CORRUPTED', `No lesson with id ${id}.`);
	}
	lesson.status = status;
	await saveLessons(resolveStateBaseDir(), lessons);
	return lesson;
}
