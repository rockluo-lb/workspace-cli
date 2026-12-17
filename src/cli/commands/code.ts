import { InvalidArgumentError, Option, type Command } from 'commander';
import { automaticHandoff } from '../../core/memory/lessons.js';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerCodeCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('code')
		.argument('<jiraKey>')
		.requiredOption('--step <number>', 'Step number', (value) => Number.parseInt(value, 10))
		.option('--dry-run', 'Do not apply source changes')
		.addOption(
			new Option('--handoff <text>', 'Record what changed and what remains after successful checks').conflicts([
				'dryRun',
				'manualHandoff',
			])
		)
		.option('--manual-handoff', 'Leave the portable handoff to a separate vibe handoff command')
		.description('Execute a single plan step')
		.action(
			async (
				jiraKey: string,
				options: { step: number; dryRun?: boolean; handoff?: string; manualHandoff?: boolean }
			) => {
				if (options.handoff !== undefined && !options.handoff.trim())
					throw new InvalidArgumentError('Empty handoff');
				const app = await getApp();
				const result = await app.orchestrator.executeStep(jiraKey, options.step, {
					dryRun: options.dryRun,
				});
				printValue(`Execute Step ${options.step}`, result);
				if (options.dryRun || options.manualHandoff) return;
				if (!options.handoff && !(await app.taskStore.loadProgress(jiraKey))?.portable) return;
				const files = result.changedFiles.map((file) => JSON.stringify(file)).join(', ') || 'none';
				const text =
					options.handoff ??
					`${automaticHandoff} ${result.verifyResults?.length ?? 0} passed. Changed files: ${files}`;
				const handoff = await app.orchestrator.recordHandoff(jiraKey, options.step, text);
				printValue('Record Handoff', { handoffPath: handoff.logPath });
				process.stdout.write('将本步检查和交接结果返回宿主，宿主接收后继续推进。\n');
			}
		);
}
