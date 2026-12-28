import type { Command } from 'commander';
import { simpleGit } from 'simple-git';
import { memoryNotice, recallForTask } from '../../core/memory/brief-memory.js';
import { readCommitIntent } from '../../core/portable/checked-commit.js';
import { recoveryContext } from '../../core/portable/continuity.js';
import type { ResumeResult } from '../../core/shared/types.js';
import { readUsage } from '../../core/state/host-usage.js';
import { output, plain } from '../output.js';
import type { QueryContext } from '../runtime.js';
import { guideLead, guideResume, printTaskFiles, printValue } from '../runtime.js';
import { guideRevision } from '../skill-text.js';
import { requireTaskEntry } from '../task-entry.js';
import { printTodoSummary } from './todo.js';

async function deliveryCheck(app: QueryContext, result: ResumeResult) {
	if (result.actionKind === 'delivery' && (await printTodoSummary(app, result.jiraKey)).length) {
		result.actionKind = 'recover';
		result.nextAction = '请先核对并解决阻塞交付的 TODO，再汇报交付结果。';
	}
}

export function registerResumeCommand(program: Command, getApp: () => Promise<QueryContext>): void {
	program
		.command('recover <jiraKey>')
		.description('Diagnose a stalled run without changing the task or Git')
		.action(async (key: string) => {
			const app = await getApp();
			const p = await requireTaskEntry(app, key);
			const { portable } = app.orchestrator;
			if (p.portable && !p.awaitingBase && p.status !== 'aborted') {
				const git = simpleGit(process.cwd());
				const status = await git.status();
				const head = await git.revparse(['HEAD']);

				const fix = p.fixes?.find((f) => !f.sha);
				const pending = await readCommitIntent(
					fix ? portable.fixIntentPath(key, p, fix.id) : portable.commitIntentPath(key, p)
				);
				const active = await portable.activeBrief(key);
				const branchChanged = status.current !== p.branch;
				const info = {
					jiraKey: key,
					runId: p.runId,
					branch: status.current,
					expectedBranch: p.branch,
					base: p.baseRef,
					head,
					dirty: !status.isClean(),
					active,
				};
				if (pending && !branchChanged) {
					const committed = head !== pending.parent;
					const matches = committed
						? (await git.raw(['show', '-s', '--format=%P', head])).trim() === pending.parent &&
							(await git.raw(['show', '-s', '--format=%B', head])).trimEnd() === pending.message.trimEnd()
						: !(await git.raw(['diff', '--cached', '--name-only', pending.tree, '--'])).trim();
					const nextAction = matches
						? fix
							? 'vibe fix ' + key + ' --finish ' + fix.id + ' --note "<Chinese verification evidence>"'
							: 'vibe commit ' + key + ' --step ' + pending.step
						: 'Preserve commits and staged files. Check the parent commit, commit message and file changes. Do not reset or delete branches.';
					printValue('Commit Recovery', {
						...info,
						...(fix ? { fixId: fix.id } : { step: pending.step }),
						committed,
						code: matches ? 'COMMIT_PENDING' : 'COMMIT_TREE_CHANGED',
						nextAction,
					});
					return guideLead('recover', nextAction);
				}
				if (branchChanged) {
					const nextAction =
						'Preserve uncommitted changes. Check the task branch and base. Ask before switching branches, overwriting files or resetting.';
					printValue('Branch Recovery', { ...info, code: 'BASE_BRANCH_CHANGED', nextAction });
					return guideLead('recover', nextAction);
				}
				if (active) printValue('Active Dispatch', active);
			}
			const result = await app.orchestrator.resumeTask(key);
			await deliveryCheck(app, result);
			printValue('Recovery', result);
			guideResume(result);
		});
	program
		.command('resume')
		.argument('<jiraKey>')
		.description('Show the next recommended action for a task')
		.action(async (jiraKey: string) => {
			const app = await getApp();
			const progress = await requireTaskEntry(app, jiraKey);
			const readReceipts = app.orchestrator.portable.receiptReader(jiraKey);
			const result = await app.orchestrator.resumeTask(jiraKey, readReceipts);
			await deliveryCheck(app, result);
			const usage = progress.runId
				? await readUsage(app.taskStore.taskDir(jiraKey), progress.runId).catch(() => undefined)
				: undefined;
			result.nextAction = result.nextAction.replace(
				'--from <plan.json>',
				'--from - (JSON on stdin or use planDraftPath)'
			);
			printValue('Resume Task', { ...result, currentStep: progress.currentStep, hosts: usage?.hosts });
			if (result.actionKind === 'repair') return guideResume(result);
			printValue(
				'Workflow Guide',
				await guideRevision(progress.portable?.definitions).catch(() => ({
					instruction: 'Guide revision unavailable. Check vibe skill.',
				}))
			);
			if (result.actionKind === 'wait' || result.actionKind === 'recover') {
				const active = await app.orchestrator.portable.activeBrief(jiraKey);
				if (active) printValue('Active Dispatch', active);
			}
			await printTaskFiles(app, jiraKey);
			const plan = await app.taskStore.loadPlan(jiraKey);
			if (plan && progress.portable) {
				const results = await app.orchestrator.portable.runResults(
					jiraKey,
					progress.portable.runId,
					readReceipts
				);
				const context = recoveryContext(plan, results);
				printValue(
					'Task Continuity',
					output.json
						? {
								goal: context.goal,
								previous: context.previous,
								revisions: context.revisions,
								lastBranchFindings: context.lastBranchFindings,
								lastVerification: context.lastVerification?.filter((item) => item.status !== 'passed'),
								notice: context.notice,
							}
						: context
				);
			}
			if (process.env.VIBE_MEMORY_RETRIEVAL !== '0') {
				try {
					const issue = await app.taskStore.loadIssue(jiraKey);
					if (issue) {
						const memory = await recallForTask(
							process.cwd(),
							issue,
							progress,
							{ role: 'lead' },
							plan ?? undefined
						);
						if (memory) printValue('Lead Memory', { notice: memoryNotice, ...memory });
						else plain('No matching local memory is enabled. Continue with the current task records.\n');
					}
				} catch {
					console.warn('Local memory is unavailable. Continue with the current task records.');
				}
			}
			guideResume(result);
		});
}
