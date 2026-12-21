import type { Command } from 'commander';
import { unlink } from 'node:fs/promises';
import { profileSchema, signalSchema } from '../../core/routing/profile.js';
import { AppError } from '../../core/shared/errors.js';
import { collect } from '../file-list.js';
import { plain } from '../output.js';
import type { AppContext } from '../runtime.js';
import { guideLead, guideResume, printValue } from '../runtime.js';
import { taskEntry } from '../task-entry.js';
import { draftPaths, intakePath, workflowInput } from '../workflow-files.js';

export function registerStartCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('base <jiraKey>')
		.requiredOption('--base <branch>', 'Confirmed branch')
		.description('Create the task branch after base confirmation')
		.action(async (key: string, { base }: { base: string }) => {
			const app = await getApp();
			printValue('Task Branch', await app.orchestrator.selectBase(key, base));
			await context(app, key);
		});
	async function context(app: AppContext, key: string) {
		try {
			printValue('Build Context', await app.orchestrator.buildContext(key));
			guideLead(
				'context',
				`vibe plan ${key} --from - (JSON on stdin) or use ${draftPaths(app, key).planDraftPath}`
			);
		} catch (error) {
			console.error('Task already started. Retry with vibe context ' + key + ' without restarting.');
			throw error;
		}
	}
	program
		.command('start')
		.argument('<jiraKey>')
		.option('--profile <name>', 'Override automatic task profile (quick, standard, complex)')
		.option(
			'--signal <name>',
			'Add a routing signal (repeatable): ' + signalSchema.options.join(', '),
			collect,
			[] as string[]
		)
		.option('--restart', 'Replace an existing run only on explicit restart')
		.option('--no-context', 'Defer automatic context collection for an imported issue')
		.requiredOption('--issue <path>', 'Use the assigned issue.json or - for Jira JSON on stdin')
		.option(
			'--base <branch>',
			'Branch to cut the task branch from, e.g. origin/feat/X; checked on the remote, with candidates when missing'
		)
		.option(
			'--group <id>',
			'Group repositories that work on the same ticket: shared decisions, one estimate, one report'
		)
		.option('--enable-skill <id>', 'Enable an optional packaged skill (repeatable)', collect, [] as string[])
		.option('--skill <path>', 'Absolute shared skill file to retain (repeatable)', collect, [] as string[])
		.option(
			'--verify-skill <path>',
			'Absolute skill file for final verification only (repeatable)',
			collect,
			[] as string[]
		)
		.option('--lead-session <id>', 'Host main session ID for a task')
		.option('--source <path>', 'Read-only source repository for a migration')
		.option('--confirm-target', 'Confirm the current directory is the only repository to modify')
		.description('Initialize a Jira-driven task workflow')
		.action(
			async (
				jiraKey: string,
				options: {
					profile?: string;
					signal: string[];
					base?: string;
					group?: string;
					source?: string;
					confirmTarget?: boolean;
					issue: string;
					restart?: boolean;
					context: boolean;
					leadSession?: string;
					enableSkill: string[];
					skill: string[];
					verifySkill: string[];
				}
			) => {
				const app = await getApp();
				const existing = await taskEntry(app, jiraKey);
				if (existing && existing.status !== 'aborted' && !options.restart)
					throw new AppError(
						'CAPABILITY_UNAVAILABLE',
						`${jiraKey} is already initialized. Run vibe resume ${jiraKey}. Use --restart only when explicitly requested.`
					);
				const result = await app.orchestrator.startTask(jiraKey, {
					profile: profileSchema.optional().parse(options.profile),
					signals: signalSchema.array().parse(options.signal),
					base: options.base,
					group: options.group,
					sourceRoot: options.source,
					issueFile: await workflowInput(app, intakePath(app, jiraKey), options.issue),
					leadSessionId:
						options.leadSession ??
						process.env.CODEX_THREAD_ID ??
						process.env.CODEX_SESSION_ID ??
						process.env.CLAUDE_CODE_SESSION_ID,
					confirmTarget: options.confirmTarget,
					enabledSkills: options.enableSkill,
					skillFiles: options.skill,
					verifySkillFiles: options.verifySkill,
				});
				const initialized = await taskEntry(app, jiraKey);
				if (!initialized || initialized.status !== 'initialized' || !initialized.runId)
					throw new AppError(
						'STATE_CORRUPTED',
						'Could not verify initialization. Check the local task state first.'
					);
				// The validated issue-import.json is now authoritative. Avoid retaining another copy outside the run.
				if (options.issue === '-') await unlink(intakePath(app, jiraKey)).catch(() => undefined);
				plain(`Initialized · ${jiraKey} · run ${initialized.runId}\n`);
				printValue('Start Task', {
					...result,
					...draftPaths(app, jiraKey),
					stateRoot: app.stateBase.baseDir,
					stateRootStatus: app.stateBase.created
						? 'created on this first start; every later start reuses it'
						: `already present; kept its ${app.stateBase.existingWorkspaces.length} workspace director(ies) untouched`,
				});
				if (result.awaitingBase) return guideResume(await app.orchestrator.resumeTask(jiraKey));
				if (options.context) await context(app, jiraKey);
				else guideLead('advance', `vibe context ${jiraKey}`);
			}
		);
}
