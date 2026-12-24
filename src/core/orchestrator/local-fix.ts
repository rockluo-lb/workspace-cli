import { rm } from 'node:fs/promises';
import { simpleGit } from 'simple-git';
import { requireDecisions } from '../approval/decision.js';
import { prepareCommands, suggestedChecks } from '../execution/test-scope.js';
import { observeStage } from '../memory/workflow-learning.js';
import { planVersion, sameSnapshot, snapshot } from '../portable/artifacts.js';
import { completeCheckedCommit, readCommitIntent, recordCommitIntent } from '../portable/checked-commit.js';
import { AppError } from '../shared/errors.js';
import type { ExecutionPlan, LocalFix, PlanStep, ProgressState } from '../shared/types.js';
import type { WorkflowServices } from './workflow-services.js';
import { reopenForVerification, requirePlan, requireProgress } from './workflow-state.js';

export async function queueLocalFix(
	services: WorkflowServices,
	progress: ProgressState,
	plan: ExecutionPlan,
	step: PlanStep,
	feedbackId?: string
) {
	const { jiraKey } = progress;
	const fixes = progress.fixes ?? [];
	const {
		description,
		commitMessage,
		expectedFiles,
		verifyCommands,
		acceptanceIds,
		dev,
		todoId,
		todoToken,
		reviewSource,
	} = step;
	const tracked = (
		await simpleGit(services.deps.rootDir).raw(['--literal-pathspecs', 'ls-files', '-z', '--', ...expectedFiles])
	).split('\0');
	if (expectedFiles.some((file) => !tracked.includes(file)))
		throw new AppError(
			'DIFF_OUT_OF_SCOPE',
			'Use explicit tracked files for a local repair. Use extend for new scope.'
		);
	const id = 'FIX-' + String(fixes.length + 1).padStart(3, '0');
	const feedback = progress.acceptanceFeedback?.find((f) => f.request.requestId === feedbackId);
	if (feedback?.fix) {
		delete feedback.fix.stepId;
		feedback.fix.fixId = id;
	}
	const fix: LocalFix = {
		id,
		afterSteps: progress.commits.length,
		planHash: planVersion(plan),
		createdAt: new Date().toISOString(),
		description,
		commitMessage,
		expectedFiles,
		verifyCommands: [
			...verifyCommands,
			...suggestedChecks(expectedFiles, verifyCommands, services.deps.config.verify.taskCommands, true),
		],
		acceptanceIds,
		dev,
		todoId,
		todoToken,
		reviewSource,
	};
	await services.deps.taskStore.saveProgress(jiraKey, {
		...reopenForVerification(progress),
		lastError: undefined,
		fixes: [...fixes, fix],
	});
	return { jiraKey, fixId: id, commitMessage, expectedFiles, nextAction: 'vibe resume ' + jiraKey };
}

export async function finishLocalFix(services: WorkflowServices, key: string, id: string, note: string) {
	const { rootDir, taskStore, verifyService, gitService } = services.deps;
	await services.portable.ensureIdle(key, false, true);
	const progress = await requireProgress(services, key);
	const fix = progress.fixes?.find((f) => !f.sha);
	if (!progress.portable || progress.status !== 'coding' || !fix || fix.id !== id || !/^FIX-\d+$/.test(id))
		throw Error('Resume the current pending fix with vibe resume ' + key);
	if (!note?.trim()) throw Error('Provide local verification evidence with --note');
	const plan = await requirePlan(services, key);
	requireDecisions(progress, plan);
	if (planVersion(plan) !== fix.planHash)
		throw Error('Plan changed during repair. Preserve the diff and inspect the plan.');
	const file = services.portable.fixIntentPath(key, progress, id);
	const check = async (files: string[], parent: string) => {
		const scoped = await prepareCommands(rootDir, fix.verifyCommands, files);
		const commands = scoped.length ? scoped : ['git diff --check ' + parent];
		const results = await verifyService.run(commands);
		fix.checks = results.map(({ command, code }) => ({ command, code }));
		await taskStore.appendLog(key, id + '.log', JSON.stringify(results));
		if (results.length !== commands.length || results.some((c) => c.code !== 0)) {
			await taskStore.saveProgress(key, progress);
			throw new AppError(
				'VERIFY_FAILED',
				'Inspect ' + id + '.log, correct the repair and retry. Preserve any existing commit.'
			);
		}
	};
	let intent = await readCommitIntent(file);
	if (!intent) {
		const before = await snapshot(rootDir, progress, plan);
		const git = simpleGit(rootDir);
		const paths = async (...args: string[]) => (await git.raw(args)).split('\0').filter(Boolean);
		const files = await paths('diff', '--no-renames', '--name-only', '-z', 'HEAD');
		const staged = await paths('diff', '--cached', '--no-renames', '--name-only', '-z');
		if (
			!files.length ||
			files.some((f) => !fix.expectedFiles.includes(f)) ||
			staged.some((f) => !files.includes(f)) ||
			(await paths('ls-files', '--others', '--exclude-standard', '-z')).length
		)
			throw new AppError('DIFF_OUT_OF_SCOPE', 'Expected only tracked changes in ' + fix.expectedFiles.join(', '));
		await check(files, before.headSha);
		if (!sameSnapshot(before, await snapshot(rootDir, progress, plan)))
			throw Error('Files changed during checks. Inspect and retry.');
		await git.raw(['--literal-pathspecs', 'add', '--', ...files]);
		if ((await git.raw(['diff', '--name-only', '-z'])).length)
			throw Error('Files changed while staging. Inspect and retry.');
		await taskStore.saveProgress(key, progress);
		intent = await recordCommitIntent(
			file,
			rootDir,
			Number(id.slice(4)),
			fix.commitMessage,
			before.headSha,
			fix.planHash,
			files
		);
	}
	if (intent.step !== Number(id.slice(4)) || intent.planHash !== fix.planHash || intent.message !== fix.commitMessage)
		throw Error('Stale repair commit intent');
	fix.sha = await completeCheckedCommit(
		rootDir,
		progress.branch,
		intent,
		() => gitService.commit(fix.commitMessage),
		(_, files) => check(files, intent.parent)
	);
	fix.note = note.trim();
	fix.completedAt = new Date().toISOString();
	await taskStore.saveProgress(key, progress);
	await rm(file, { force: true });
	await observeStage(services.deps, key, fix);
	return { jiraKey: key, fixId: id, sha: fix.sha, checks: fix.checks };
}
