import fs from 'fs-extra';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { requireDecisions } from '../approval/decision.js';
import { shellQuote } from '../execution/files-placeholder.js';
import { planVersion } from '../portable/artifacts.js';
import { completeCheckedCommit, readCommitIntent, recordCommitIntent } from '../portable/checked-commit.js';
import { AppError } from '../shared/errors.js';
import type { CommitStepResult, ExecutionPlan, PlanStep, ProgressState } from '../shared/types.js';
import { assertValidCommitMessage } from '../shared/validation.js';
import { assertStepTransition } from '../state/state-machine.js';
import { otherStepFiles } from './plan-state.js';
import type { WorkflowServices } from './workflow-services.js';
import { hasCurrentCheck, requirePlan, requireProgress, requireRepoContext } from './workflow-state.js';

export async function commitStep(
	services: WorkflowServices,
	jiraKey: string,
	stepId: number
): Promise<CommitStepResult> {
	const plan = await requirePlan(services, jiraKey);
	const progress = await requireProgress(services, jiraKey);
	requireDecisions(progress, plan);
	const step = plan.steps.find((item) => item.id === stepId);
	if (!step) {
		throw new AppError('STEP_NOT_FOUND', `Step ${stepId} not found for ${jiraKey}`);
	}
	const intentPath = progress.portable ? services.portable.commitIntentPath(jiraKey, progress) : undefined;
	const pending = intentPath && (await readCommitIntent(intentPath));
	const runCommit = () => services.deps.gitService.commit(step.commitMessage);
	const recheck = async (head: string, files: string[]) => {
		const guard = services.deps.diffGuard.validate(step, files, otherStepFiles(plan, stepId));
		if (!guard.ok) throw new AppError('DIFF_OUT_OF_SCOPE', guard.errors.join('; '));
		const result = await services.deps.executor.execute({
			jiraKey,
			step,
			repoContext: await requireRepoContext(services, jiraKey),
			changedFiles: files,
		});
		const checks = result.verifyResults ?? [];
		await services.deps.taskStore.appendLog(
			jiraKey,
			'step-' + stepId + '.log',
			JSON.stringify({
				postHookHead: head,
				files,
				checks: checks.map(({ command, code }) => ({ command, code })),
			})
		);
		if (!checks.length || checks.some((c) => c.code !== 0))
			throw new AppError(
				'VERIFY_FAILED',
				'Commit ' +
					head +
					' retained. Post-hook checks failed. Inspect the step log before retrying. Do not reset.'
			);
	};
	if (pending) {
		await services.portable.ensureIdle(jiraKey, true);
		if (
			progress.status === 'aborted' ||
			pending.planHash !== planVersion(plan) ||
			pending.step !== stepId ||
			pending.message !== step.commitMessage
		)
			throw new Error(
				`Checked commit intent refers to step ${pending.step}; restore its reviewed plan before retrying`
			);
		const sha = await completeCheckedCommit(services.deps.rootDir, progress.branch, pending, runCommit, recheck);
		return recordStepCommit(services, jiraKey, progress, plan, step, sha, pending.files, [], intentPath);
	}
	if (step.status === 'committed') {
		throw new AppError('STEP_ALREADY_COMMITTED', `Step ${stepId} is already committed.`);
	}
	if (step.status === 'pending' || step.status === 'failed') {
		throw new AppError(
			'STEP_NOT_CHECKED',
			`Step ${stepId} has not passed its step check. Run \`vibe code ${jiraKey} --step ${stepId}\` until it passes before committing.`
		);
	}

	if (progress.portable) {
		await services.portable.ensureIdle(jiraKey);
		await services.portable.requirePass(jiraKey, 'coding', stepId);
	} else if (!(await hasCurrentCheck(services, progress, plan, stepId))) {
		throw new AppError(
			'STEP_NOT_CHECKED',
			`Missing or stale checks. Rerun vibe code ${jiraKey} --step ${stepId} before committing.`
		);
	}
	assertValidCommitMessage(step.commitMessage, services.deps.config.jira.allowedPrefixes);
	const changedFiles = await services.deps.gitService.getDiffFiles();
	if (changedFiles.length === 0) {
		throw new AppError('DIFF_OUT_OF_SCOPE', `No diff found for step ${stepId}.`);
	}

	const guard = services.deps.diffGuard.validate(step, changedFiles, otherStepFiles(plan, stepId));
	if (!guard.ok) {
		const outOfScope = guard.outOfScope ?? [];
		const hint =
			outOfScope.length > 0
				? `\nIf these files belong to step ${stepId}, run:\nvibe scope ${jiraKey} --step ${stepId} ${outOfScope.map((file) => `--file ${shellQuote(file)}`).join(' ')}`
				: '';
		throw new AppError('DIFF_OUT_OF_SCOPE', `${guard.errors.join('; ')}${hint}`);
	}

	const git = progress.portable ? simpleGit(services.deps.rootDir) : undefined;
	if (git) {
		const staged = (await git.raw(['diff', '--cached', '--name-only', '--no-renames', '-z']))
			.split('\0')
			.filter(Boolean);
		if (staged.some((file) => !changedFiles.includes(path.normalize(file))))
			throw new Error('Vibe commit found staged files outside the checked changes');
	}
	await services.deps.gitService.addFiles(changedFiles);

	const sha = intentPath
		? await completeCheckedCommit(
				services.deps.rootDir,
				progress.branch,
				await recordCommitIntent(
					intentPath,
					services.deps.rootDir,
					stepId,
					step.commitMessage,
					progress.commits.at(-1)?.sha ?? progress.portable!.baseSha,
					planVersion(plan),
					changedFiles
				),
				runCommit,
				recheck
			)
		: await runCommit();
	return recordStepCommit(services, jiraKey, progress, plan, step, sha, changedFiles, guard.warnings, intentPath);
}

async function recordStepCommit(
	services: WorkflowServices,
	jiraKey: string,
	progress: ProgressState,
	plan: ExecutionPlan,
	step: PlanStep,
	sha: string,
	changedFiles: string[],
	warnings: string[],
	intentPath?: string
): Promise<CommitStepResult> {
	const stepId = step.id;
	if (step.status !== 'committed') {
		assertStepTransition(step.status, 'committed');
		step.status = 'committed';
		// Legacy plans collect actual paths. Vibe plans retain the approved scope.
		if (!progress.portable) step.expectedFiles = [...new Set([...step.expectedFiles, ...changedFiles])].sort();
		await services.deps.taskStore.savePlan(jiraKey, plan);
	}
	delete progress.checkedStep;
	const recorded = progress.commits.find((item) => item.step === stepId);
	if (recorded && recorded.sha !== sha) throw new Error('Step already records a different commit');
	if (!recorded) {
		progress.completedSteps = [...new Set([...progress.completedSteps, stepId])].sort((a, b) => a - b);
		progress.commits = [...progress.commits, { step: stepId, sha, message: step.commitMessage }];
		progress.currentStep = stepId;
		await services.deps.taskStore.saveProgress(jiraKey, progress);
		await services.deps.taskStore.appendLog(jiraKey, `step-${stepId}.log`, `Committed step ${stepId} as ${sha}`);
	}
	if (intentPath) await fs.remove(intentPath);
	return {
		jiraKey,
		stepId,
		sha,
		message: step.commitMessage,
		...(warnings.length > 0 ? { warnings } : {}),
	};
}
