import type { Command } from 'commander';
import { profileSchema, signalSchema } from '../../core/routing/profile.js';
import { AppError } from '../../core/shared/errors.js';
import { collect } from '../file-list.js';
import type { AppContext } from '../runtime.js';
import { guideLead, printValue } from '../runtime.js';
import { taskEntry } from '../task-entry.js';

export function registerStartCommand(program: Command, getApp: () => Promise<AppContext>): void {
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
		.option('--issue <path>', 'Start a portable task from a retrieved Jira snapshot')
		.option(
			'--base <branch>',
			'Branch to cut the task branch from, e.g. origin/feat/X; checked on the remote, with candidates when missing'
		)
		.option(
			'--group <id>',
			'Group repositories that work on the same ticket: shared decisions, one estimate, one report'
		)
		.option('--strict', 'Require delegated plan and branch review, signed results, and a managed branch')
		.option('--host-enforced', 'Confirm the host isolates worker identities, signing, state, and write permissions')
		.option('--host-public-key <path>', 'Host Ed25519 public key in PEM format for strict role results')
		.option(
			'--enable-skill <id>',
			'Enable an optional packaged skill for a portable run (repeatable)',
			collect,
			[] as string[]
		)
		.option(
			'--skill <path>',
			'Absolute shared skill file to retain for a strict run (repeatable)',
			collect,
			[] as string[]
		)
		.option(
			'--verify-skill <path>',
			'Absolute skill file for final verification only in a strict run (repeatable)',
			collect,
			[] as string[]
		)
		.option('--lead-session <id>', 'Host main session ID for a portable task')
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
					issue?: string;
					restart?: boolean;
					context: boolean;
					leadSession?: string;
					strict?: boolean;
					hostEnforced?: boolean;
					hostPublicKey?: string;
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
						`${jiraKey} 已初始化。运行 vibe resume ${jiraKey} 继续。仅在用户明确要求重启时使用 --restart。`
					);
				if (options.leadSession && !options.issue)
					throw new AppError('JIRA_FETCH_FAILED', 'Host sessions require a real Jira snapshot via --issue.');
				const result = await app.orchestrator.startTask(jiraKey, {
					profile: profileSchema.optional().parse(options.profile),
					signals: signalSchema.array().parse(options.signal),
					base: options.base,
					group: options.group,
					sourceRoot: options.source,
					issueFile: options.issue,
					leadSessionId: options.leadSession,
					confirmTarget: options.confirmTarget,
					strict: options.strict,
					hostEnforced: options.hostEnforced,
					hostPublicKey: options.hostPublicKey,
					enabledSkills: options.enableSkill,
					skillFiles: options.skill,
					verifySkillFiles: options.verifySkill,
				});
				const initialized = await taskEntry(app, jiraKey);
				if (!initialized || initialized.status !== 'initialized' || !initialized.runId)
					throw new AppError('STATE_CORRUPTED', '未能核实初始化记录，请先核对本地任务状态。');
				process.stdout.write(`已初始化 · ${jiraKey} · run ${initialized.runId}\n`);
				printValue('Start Task', {
					...result,
					stateRoot: app.stateBase.baseDir,
					stateRootStatus: app.stateBase.created
						? 'created on this first start; every later start reuses it'
						: `already present; kept its ${app.stateBase.existingWorkspaces.length} workspace director(ies) untouched`,
				});
				if (options.issue && options.context) {
					try {
						printValue('Build Context', await app.orchestrator.buildContext(jiraKey));
						guideLead('context');
					} catch (error) {
						console.error(`Task already started. Retry with vibe context ${jiraKey} without restarting.`);
						throw error;
					}
				} else guideLead('advance', `vibe context ${jiraKey}`);
			}
		);
}
