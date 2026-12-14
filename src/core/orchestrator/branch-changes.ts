import { simpleGit } from 'simple-git';
import { requireDecisions } from '../approval/decision.js';
import { prepareCommands } from '../execution/test-scope.js';
import { sameSnapshot, snapshot } from '../portable/artifacts.js';
import { AppError } from '../shared/errors.js';
import type { PlanStep, StepType, SyncResult, TweakResult } from '../shared/types.js';
import { assertValidCommitMessage, commitBody } from '../shared/validation.js';
import { renderPlanMarkdown } from '../templates/plan-template.js';
import { renderStepReport } from '../templates/report-template.js';
import { STEP_LABELS } from './plan-state.js';
import { resumeTask } from './task-recovery.js';
import type { WorkflowServices } from './workflow-services.js';
import { assertAllStepsCommitted, reopenForVerification, requirePlan, requireProgress } from './workflow-state.js';

/** Lets lead commit a small change itself; it is checked, recorded as a step, and reopens review. */
export async function tweakTask(
	services: WorkflowServices,
	jiraKey: string,
	message: string,
	options: { type?: StepType } = {}
): Promise<TweakResult> {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	requireDecisions(progress, plan);
	if (progress.portable?.strict)
		throw new Error('Strict tasks delegate every change; use vibe fix and dispatch coding');
	if (progress.portable) await services.portable.ensureIdle(jiraKey);
	if (['initialized', 'context_ready', 'planned', 'reviewing', 'aborted'].includes(progress.status)) {
		throw new AppError('PLAN_NOT_APPROVED', `Task ${jiraKey} is ${progress.status}; tweaks need an approved plan.`);
	}
	assertAllStepsCommitted(jiraKey, plan);
	const body = commitBody(message, '');
	if (!body) throw new AppError('STATE_CORRUPTED', 'A tweak needs a non-empty message.');
	const type = options.type ?? 'fix';
	const commitMessage = `${type}(${jiraKey}): ${body}`;
	assertValidCommitMessage(commitMessage, services.deps.config.jira.allowedPrefixes);

	const beforeCheck = await snapshot(services.deps.rootDir, progress, plan);
	const files = await services.deps.gitService.getDiffFiles();
	if (files.length === 0) throw new AppError('DIFF_OUT_OF_SCOPE', 'No changes to tweak.');
	const lines = (await services.deps.gitService.getDiffStat()).reduce(
		(sum, stat) => sum + stat.insertions + stat.deletions,
		0
	);
	if (files.length > TWEAK_MAX_FILES || lines > TWEAK_MAX_LINES) {
		throw new AppError(
			'DIFF_OUT_OF_SCOPE',
			`A tweak allows at most ${TWEAK_MAX_FILES} files and ${TWEAK_MAX_LINES} changed lines (got ${files.length} files, ${lines} lines). Use \`vibe fix ${jiraKey}\` and a coding step instead.`
		);
	}
	const stepId = Math.max(0, ...plan.steps.map((item) => item.id)) + 1;
	const step: PlanStep = {
		id: stepId,
		title: `${STEP_LABELS[type]}: ${body}`,
		description: `Lead tweak: ${body}`,
		expectedFiles: [...files].sort(),
		verifyCommands: services.deps.config.verify.stepCommands,
		commitMessage,
		status: 'pending',
		origin: 'tweak',
	};
	const guard = services.deps.diffGuard.validate(step, files);
	if (!guard.ok) throw new AppError('DIFF_OUT_OF_SCOPE', guard.errors.join('; '));
	const results = await services.deps.verifyService.run(
		await prepareCommands(services.deps.rootDir, step.verifyCommands, files)
	);
	await services.deps.taskStore.writeReport(
		jiraKey,
		`step-${stepId}-report.md`,
		renderStepReport(step, [`Lead tweak: ${body}`], results)
	);
	if (!results.length) throw new AppError('VERIFY_FAILED', 'No applicable tweak checks.');
	const failed = results.filter((item) => item.code !== 0);
	if (failed.length > 0) {
		throw new AppError(
			'VERIFY_FAILED',
			`Tweak checks failed: ${failed.map((item) => `${item.command} exited ${item.code}`).join('; ')}`
		);
	}

	if (!sameSnapshot(beforeCheck, await snapshot(services.deps.rootDir, progress, plan)))
		throw new AppError(
			'STEP_NOT_CHECKED',
			'Files changed during tweak checks. Review changes and rerun vibe tweak.'
		);
	await services.deps.gitService.addFiles(files);
	const sha = await services.deps.gitService.commit(commitMessage);
	step.status = 'committed';
	plan.steps = [...plan.steps, step];
	await services.deps.taskStore.savePlan(jiraKey, plan);
	await services.deps.taskStore.writeTaskFile(jiraKey, 'plan.md', renderPlanMarkdown(plan));
	const next = reopenForVerification(progress);
	next.completedSteps = [...new Set([...next.completedSteps, stepId])].sort((a, b) => a - b);
	next.commits = [...next.commits, { step: stepId, sha, message: commitMessage }];
	next.currentStep = stepId;
	await services.deps.taskStore.saveProgress(jiraKey, next);
	await services.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Lead tweak committed as ${sha}`);
	return {
		jiraKey,
		stepId,
		sha,
		message: commitMessage,
		files: step.expectedFiles,
		checks: results.map(({ command, code }) => ({ command, code })),
		nextAction: (await resumeTask(services, jiraKey)).nextAction,
	};
}

/** Records commits made on the task branch outside vibe, so state matches the branch again. */
export async function syncTask(services: WorkflowServices, jiraKey: string): Promise<SyncResult> {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	if (progress.portable?.strict)
		throw new Error('Strict tasks reject unmanaged commits; use Vibe to review and commit dispatched coding');
	if (progress.portable) await services.portable.ensureIdle(jiraKey);
	if (progress.status === 'aborted') throw new AppError('STATE_CORRUPTED', `Task ${jiraKey} is aborted.`);
	assertAllStepsCommitted(jiraKey, plan);
	const git = simpleGit(services.deps.rootDir);
	const branch = await services.deps.gitService.getCurrentBranch();
	if (branch !== progress.branch) {
		throw new AppError('STATE_CORRUPTED', `Check out ${progress.branch} before syncing (on ${branch}).`);
	}
	const base =
		progress.portable?.baseSha ??
		(progress.commits[0] ? `${progress.commits[0].sha}^` : (progress.baseRef ?? services.deps.config.baseBranch));
	const known = new Set(progress.commits.map((commit) => commit.sha));
	const log = await git.raw(['log', '--reverse', '--pretty=format:%H%x09%s', `${base}..HEAD`]);
	const external = log
		.split('\n')
		.map((line) => line.split('\t'))
		.filter(([sha, subject]) => sha && subject !== undefined && !known.has(sha))
		.map(([sha, subject]) => ({ sha: sha!, message: subject! }));
	const missing = [];
	for (const commit of progress.commits) {
		try {
			await git.raw(['merge-base', '--is-ancestor', commit.sha, 'HEAD']);
		} catch {
			missing.push(commit);
		}
	}

	const adopted = [];
	let nextId = Math.max(0, ...plan.steps.map((item) => item.id));
	for (const commit of external) {
		nextId += 1;
		const files = (await git.raw(['show', '--name-only', '--pretty=format:', commit.sha]))
			.split('\n')
			.map((line) => line.trim())
			.filter(Boolean);
		plan.steps.push({
			id: nextId,
			title: commit.message,
			description: 'Recorded from a commit made outside vibe.',
			expectedFiles: files.sort(),
			verifyCommands: services.deps.config.verify.stepCommands,
			commitMessage: commit.message,
			status: 'committed',
			origin: 'sync',
		});
		adopted.push({ step: nextId, sha: commit.sha, message: commit.message });
	}
	let next = progress;
	if (adopted.length > 0 || missing.length > 0) {
		await services.deps.taskStore.savePlan(jiraKey, plan);
		await services.deps.taskStore.writeTaskFile(jiraKey, 'plan.md', renderPlanMarkdown(plan));
		next = reopenForVerification(progress);
		next.commits = [...next.commits, ...adopted];
		next.completedSteps = [...next.completedSteps, ...adopted.map((item) => item.step)];
		await services.deps.taskStore.saveProgress(jiraKey, next);
		await services.deps.taskStore.appendLog(
			jiraKey,
			'sync.log',
			`Recorded ${adopted.length} external commit(s); ${missing.length} recorded commit(s) no longer in history`
		);
	}
	return {
		jiraKey,
		adopted,
		missing,
		status: next.status,
		nextAction: (await resumeTask(services, jiraKey)).nextAction,
	};
}

/** Lead tweaks stay small; anything larger goes through a coding step. */
const TWEAK_MAX_FILES = 3;

const TWEAK_MAX_LINES = 40;
