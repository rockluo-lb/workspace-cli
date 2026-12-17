import { Option, type Command } from 'commander';
import type { StepType } from '../../core/shared/types.js';
import { collect, readFileList, STEP_TYPES } from '../file-list.js';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

interface StepOptions {
	message: string;
	file: string[];
	acceptance: string[];
	filesFrom?: string;

	type?: StepType;
	description?: string;
}

function addStepOptions(command: Command, defaultType: StepType): Command {
	return command
		.requiredOption('--message <text>', 'Commit message body for the new step')
		.option('--file <path>', 'File or glob the step may change (repeat for several)', collect, [] as string[])
		.option('--files-from <path>', 'Text file listing one file or glob per line')
		.option(
			'--acceptance <id>',
			'Acceptance criterion assigned to this repair step (repeatable)',
			collect,
			[] as string[]
		)
		.addOption(new Option('--type <type>', 'Commit prefix of the step').choices(STEP_TYPES).default(defaultType))
		.option('--description <text>', 'Step description for the brief and plan');
}

export function registerFixCommand(program: Command, getApp: () => Promise<AppContext>): void {
	addStepOptions(program.command('fix').argument('<jiraKey>'), 'fix')
		.description('Append a follow-up step (fix, refactor or style) after all plan steps are committed')
		.action(async (jiraKey: string, options: StepOptions) => {
			const app = await getApp();
			const files = [...options.file, ...(await readFileList(options.filesFrom))];
			const result = await app.orchestrator.addFixStep(jiraKey, options.message, files, {
				type: options.type,
				description: options.description,
				acceptanceIds: options.acceptance,
			});
			printValue('Add Step', result);
		});

	addStepOptions(program.command('extend').argument('<jiraKey>'), 'feat')
		.description('Append a step that widens the scope; the plan must pass vibe review again')
		.action(async (jiraKey: string, options: StepOptions) => {
			const app = await getApp();
			const files = [...options.file, ...(await readFileList(options.filesFrom))];
			const result = await app.orchestrator.addFixStep(jiraKey, options.message, files, {
				type: options.type,
				description: options.description,
				acceptanceIds: options.acceptance,
				replan: true,
			});
			printValue('Extend Plan', result);
		});
}
