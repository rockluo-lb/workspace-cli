import { Command } from 'commander';
import process from 'node:process';
import { createQueryApp } from '../core/create-app.js';
import { AppError, toAppError } from '../core/shared/errors.js';
import { ensureStateBaseDir, resolveWorkspaceStateDir } from '../core/shared/state-paths.js';
import { currentHost, recordHost, syncClaude } from '../core/state/host-usage.js';
import { acquireWriteLock } from '../core/state/write-lock.js';
import { registerAbortCommand } from './commands/abort.js';
import { registerBriefCommand } from './commands/brief.js';
import { registerCleanCommand } from './commands/clean.js';
import { registerCodeCommand } from './commands/code.js';
import { registerCommitCommand } from './commands/commit.js';
import { registerContextCommand } from './commands/context.js';
import { registerDashboardCommand } from './commands/dashboard.js';
import { registerDecisionCommand } from './commands/decision.js';
import { registerDispatchCommands } from './commands/dispatch.js';
import { registerFixCommand } from './commands/fix.js';
import { registerGroupCommand } from './commands/group.js';
import { registerHandoffCommand } from './commands/handoff.js';
import { registerHooksCommand } from './commands/hooks.js';
import { registerLearnCommand } from './commands/learn.js';
import { registerMemoryCommand } from './commands/memory.js';
import { registerPlanCommand } from './commands/plan.js';
import { registerPrCommand } from './commands/pr.js';
import { registerProductivityCommands } from './commands/productivity.js';
import { registerResumeCommand } from './commands/resume.js';
import { registerReviewCommand } from './commands/review.js';
import { registerScopeCommand } from './commands/scope.js';
import { registerShowCommand } from './commands/show.js';
import { registerSkillCommand } from './commands/skill.js';
import { registerStartCommand } from './commands/start.js';
import { printTodoSummary, registerTodoCommand } from './commands/todo.js';
import { registerUsageCommand } from './commands/usage.js';
import { registerVerifyCommand } from './commands/verify.js';
import { finish, output } from './output.js';
import { renderErrorScreen } from './render.js';
import { createAppLoader, guideLead } from './runtime.js';
import { requireTaskEntry, taskEntry } from './task-entry.js';

async function main(): Promise<void> {
	const program = new Command();
	const getApp = createAppLoader(process.cwd());
	const query = () => createQueryApp(process.cwd());

	program.option('--host <name>', 'Host agent label for local workflow metadata');
	program.option('--json', 'Return one structured workflow result');
	if (process.argv.includes('--json')) {
		output.json = true;
		program.exitOverride().configureOutput({ writeErr: () => {} });
	}
	program.name('vibe').description('Jira-driven step-based vibe coding workflow CLI').version('0.1.0');

	program.commandsGroup('Main workflow:');
	registerSkillCommand(program);
	registerStartCommand(program, getApp);
	registerContextCommand(program, getApp);
	registerPlanCommand(program, getApp);
	registerReviewCommand(program, getApp);
	registerDecisionCommand(program, getApp, query);
	registerCodeCommand(program, getApp);
	registerCommitCommand(program, getApp);
	registerVerifyCommand(program, getApp);
	registerPrCommand(program, getApp);

	program.commandsGroup('Host protocol:');
	registerHooksCommand(program);
	registerBriefCommand(program, getApp);
	registerDispatchCommands(program, getApp);
	registerUsageCommand(program, getApp);
	registerTodoCommand(program, getApp);
	registerHandoffCommand(program, getApp);

	program.commandsGroup('Recovery and compatibility:');
	registerShowCommand(program, query);
	registerResumeCommand(program, query);
	registerAbortCommand(program, getApp);
	registerScopeCommand(program, getApp);
	registerFixCommand(program, getApp);
	registerCleanCommand(program);
	program.helpCommand(true);

	program.commandsGroup('Optional features:');
	registerDashboardCommand(program);
	registerGroupCommand(program, getApp);
	registerProductivityCommands(program, getApp);
	registerLearnCommand(program, getApp);
	registerMemoryCommand(program);

	const taskCommands = new Set([
		'base',
		'context',
		'plan',
		'review',
		'code',
		'commit',
		'verify',
		'screenshot',
		'pr',
		'brief',
		'dispatch',
		'result',
		'finish',
		'handoff',
		'fix',
		'extend',
		'scope',
		'dispatch-cancel',
		'reviewer-replace',
	]);
	program.hook('postAction', async (_, command) => {
		if (command.name() === 'decision' && command.opts().wait !== undefined) return;
		if (
			command.parent === program &&
			(['plan', 'result', 'finish', 'decision', 'todo'].includes(command.name()) ||
				output.lead?.action?.startsWith('vibe pr ')) &&
			(command.name() !== 'todo' || command.opts().done || command.opts().reopen)
		) {
			try {
				const blockers = await printTodoSummary(release ? await getApp() : await query(), command.args[0]!);
				if (blockers.length && output.lead?.action?.startsWith('vibe pr '))
					guideLead(
						'recover',
						'Resolve blocking TODOs before delivery. Ask about unresolved choices and archive verified fixes with evidence.'
					);
			} catch {
				console.warn(
					'TODO summary unavailable. Check vibe todo before delivery. Do not replay the previous action.'
				);
			}
		}
		const host = currentHost(program.opts().host);
		if (
			!host ||
			command.parent !== program ||
			!release ||
			(!taskCommands.has(command.name()) && !['start', 'decision'].includes(command.name()))
		)
			return;
		const key = command.args[0]!;
		try {
			const app = await getApp();
			const p = await taskEntry(app, key);
			if (p?.runId) {
				const dir = app.taskStore.taskDir(key);
				await recordHost(dir, p.runId, host);
				if (host === 'claude') await syncClaude(dir, p);
			}
		} catch {
			// Tool telemetry must never turn a successful workflow action into a retry.
		}
	});
	let release: (() => Promise<void>) | undefined;
	program.hook('preAction', async (_program, command) => {
		output.json =
			!!program.opts().json &&
			!['dashboard', 'memory', 'skill'].includes(command.name()) &&
			command.parent === program;
		if (output.json && command.name() === 'decision' && command.opts().confirm)
			throw new AppError('PLAN_INVALID', 'Use --approve and --reply for JSON mode.');
		if (['dashboard', 'skill', 'clean', 'show', 'resume', 'recover'].includes(command.name())) return;
		if (command.parent !== program) return;
		const workspaceReport = command.name() === 'report' && command.opts().all;
		if (!workspaceReport && !command.args[0]) return;
		if (
			command.name() === 'decision' &&
			(Object.keys(command.opts()).length === 0 ||
				command.opts().wait !== undefined ||
				command.opts().timeout !== undefined)
		)
			return;
		const stateBase = await ensureStateBaseDir();
		release = await acquireWriteLock(
			resolveWorkspaceStateDir(process.cwd(), stateBase.baseDir),
			workspaceReport ? undefined : command.args[0]
		);
		const app = await getApp(stateBase);
		if (taskCommands.has(command.name())) await requireTaskEntry(app, command.args[0]!);
	});
	try {
		await program.parseAsync(process.argv);
	} finally {
		await release?.();
	}
}

main()
	.then(() => finish())
	.catch((error) => {
		if (error.exitCode === 0) return;
		if (output.json) {
			const failure = error.code?.startsWith?.('commander.')
				? new AppError('PLAN_INVALID', error.message)
				: toAppError(error);
			if (failure.code === 'TARGET_NOT_CONFIRMED') guideLead('target');
			else if (failure.code === 'PLAN_INVALID' && failure.message.startsWith('Resolve blocking questions'))
				guideLead('clarify', failure.message);
			else if (!output.lead && failure.code !== 'TASK_NOT_INITIALIZED') guideLead('recover', failure.message);
			finish(failure);
			process.exitCode = failure.exitCode;
			return;
		}
		const appError = toAppError(error);
		const details =
			error instanceof AppError && error.cause instanceof Error
				? (error.cause.stack ?? error.cause.message)
				: undefined;
		process.stderr.write(renderErrorScreen(appError.code, appError.message, details));
		if (error instanceof AppError && error.cause instanceof Error) {
			process.stderr.write('\n');
		}
		if (appError.code === 'TARGET_NOT_CONFIRMED') guideLead('target');
		if (appError.code === 'PLAN_INVALID' && appError.message.startsWith('Resolve blocking questions'))
			guideLead('clarify');
		process.exit(appError.exitCode);
	});
