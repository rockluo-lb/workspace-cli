import { Option, type Command } from 'commander';
import type { StepType } from '../../core/shared/types.js';
import { collect, readFileList, STEP_TYPES } from '../file-list.js';
import type { AppContext } from '../runtime.js';
import { printAfterWrite, printValue } from '../runtime.js';
import { readTodos } from './todo.js';

interface StepOptions {
	message: string;
	finish?: string;
	failedAcceptance?: string;
	note?: string;
	dev?: string;
	todo?: string;
	finding?: string[];
	file: string[];
	acceptance: string[];
	filesFrom?: string;

	type?: StepType;
	description?: string;
}

function addStepOptions(command: Command, defaultType: StepType): Command {
	return command
		.option('--message <text>', 'Commit message body for the new step')
		.option('--file <path>', 'File or glob the step may change (repeat for several)', collect, [] as string[])
		.option('--files-from <path>', 'Text file listing one file or glob per line')
		.option(
			'--acceptance <id>',
			'Acceptance criterion assigned to this repair step (repeatable)',
			collect,
			[] as string[]
		)
		.addOption(new Option('--type <type>', 'Commit prefix of the step').choices(STEP_TYPES).default(defaultType))
		.option('--dev <owner>', 'Assign infra, business or a named module')
		.option('--description <text>', 'Step description for the brief and plan');
}

export function registerFixCommand(program: Command, getApp: () => Promise<AppContext>): void {
	addStepOptions(program.command('fix').argument('<jiraKey>'), 'fix')
		.option(
			'--finding <id>',
			'Link an open branch finding and infer its file and acceptance scope (repeatable)',
			collect,
			[] as string[]
		)
		.option(
			'--failed-acceptance <id>',
			'Confirmed failure of a defined criterion requiring the standard repair workflow'
		)
		.option('--finish <id>', 'Check and commit a pending local repair')
		.option('--note <text>', 'Chinese self-review and verification evidence')
		.option('--todo <token>', 'Route an open TODO to its responsible developer')
		.description('Repair tracked files locally or route failed acceptance to the standard workflow')
		.action(async (jiraKey: string, options: StepOptions) => {
			const app = await getApp();
			if (options.finish) {
				if (
					!options.note ||
					options.message ||
					options.file.length ||
					options.filesFrom ||
					options.finding?.length ||
					options.todo ||
					options.failedAcceptance ||
					options.acceptance.length
				)
					throw Error('Use --finish <id> --note <verification evidence> alone');
				const result = await app.orchestrator.finishFix(jiraKey, options.finish, options.note);
				const pending = (await app.taskStore.loadProgress(jiraKey))?.fixes?.some((f) => !f.sha);
				if (pending) return printAfterWrite(app, jiraKey, 'Local Fix', result);
				return printValue('Local Fix', {
					...result,
					nextAction:
						'Repair complete. Report in Simplified Chinese. Resume for final branch review and verification only when delivering.',
				});
			}
			if (!options.message || options.note) throw Error('Provide --message to start a repair');
			const files = [...options.file, ...(await readFileList(options.filesFrom))];
			const todo =
				options.todo !== undefined
					? (await readTodos(app, jiraKey)).items.find((t) => t.token === options.todo && !t.completion)
					: undefined;
			if (options.todo !== undefined && !todo)
				throw Error('TODO changed or completed. Read the current list again.');
			const result = await app.orchestrator.startFix(jiraKey, options.message, files, {
				failedAcceptance: options.failedAcceptance,
				type: options.type,
				dev: options.dev ?? todo?.dev,
				todoToken: todo?.token,
				todoId: todo?.id,
				findingIds: options.finding,
				description:
					options.description ??
					(todo ? [todo.observed, todo.expected, todo.disposition].join(' · ') : undefined),
				acceptanceIds: options.acceptance,
			});
			await printAfterWrite(app, jiraKey, 'fixId' in result ? 'Local Fix' : 'Add Step', result);
		});

	addStepOptions(program.command('extend').argument('<jiraKey>'), 'feat')
		.description('Append a step that widens the scope; the plan must pass vibe review again')
		.action(async (jiraKey: string, options: StepOptions) => {
			const app = await getApp();
			const files = [...options.file, ...(await readFileList(options.filesFrom))];
			if (!options.message) throw Error('Provide --message');
			const result = await app.orchestrator.addFixStep(jiraKey, options.message, files, {
				type: options.type,
				description: options.description,
				acceptanceIds: options.acceptance,
				dev: options.dev,
				replan: true,
			});
			await printAfterWrite(app, jiraKey, 'Extend Plan', result);
		});
}
