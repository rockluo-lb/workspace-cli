import { InvalidArgumentError, Option, type Command } from 'commander';
import { CONFIDENCE_LEVELS, ESTIMATE_ROLES, USAGE_MODES, VARIANCE_REASONS } from '../../core/productivity/ledger.js';
import type { AiUsageMode, EstimateConfidence, EstimateRole, VarianceReason } from '../../core/shared/types.js';
import { collect } from '../file-list.js';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

function hours(value: string): number {
	const parsed = Number(value);
	if (!Number.isFinite(parsed)) throw new InvalidArgumentError('Expected a number of hours.');
	return parsed;
}

/** `na` records that the engineer could not give reliable hours, instead of a made-up number. */
function hoursOrNa(value: string): number | null {
	return value.trim().toLowerCase() === 'na' ? null : hours(value);
}

function variance(value: string, previous: VarianceReason[]): VarianceReason[] {
	if (!(VARIANCE_REASONS as readonly string[]).includes(value)) {
		throw new InvalidArgumentError(`Expected one of: ${VARIANCE_REASONS.join(', ')}.`);
	}
	return [...previous, value as VarianceReason];
}

export function registerProductivityCommands(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('estimate')
		.argument('<jiraKey>')
		.addOption(new Option('--role <role>', 'Whose estimate this is').choices(ESTIMATE_ROLES).default('dev'))
		.requiredOption('--without-ai <hours>', 'Engineer estimate for working without AI', hours)
		.requiredOption('--with-ai <hours>', 'Engineer estimate for working with AI', hours)
		.addOption(
			new Option('--confidence <level>', 'Estimation confidence').choices(CONFIDENCE_LEVELS).makeOptionMandatory()
		)
		.option('--assumption <text>', 'Assumption or risk behind the estimate (repeat)', collect, [] as string[])
		.option('--revise', 'Record a revised estimate; the original stays as recorded')
		.option('--reason <text>', 'Why the estimate was revised (required with --revise)')
		.description('Record the engineer’s with-AI and without-AI estimates before implementation')
		.action(
			async (
				jiraKey: string,
				options: {
					role: EstimateRole;
					withoutAi: number;
					withAi: number;
					confidence: EstimateConfidence;
					assumption: string[];
					revise?: boolean;
					reason?: string;
				}
			) => {
				const app = await getApp();
				const result = await app.orchestrator.productivity.estimate(jiraKey, {
					role: options.role,
					withoutAiHours: options.withoutAi,
					withAiHours: options.withAi,
					confidence: options.confidence,
					assumptions: options.assumption,
					revise: options.revise,
					reason: options.reason,
				});
				printValue('Record Estimate', result);
			}
		);

	program
		.command('close')
		.argument('<jiraKey>')
		.addOption(new Option('--role <role>', 'Whose hours these are').choices(ESTIMATE_ROLES).default('dev'))
		.requiredOption('--actual <hours|na>', 'Actual human working hours, or `na` when unknown', hoursOrNa)
		.option(
			'--variance <reason>',
			`Main reason actual differs from the estimate (repeat): ${VARIANCE_REASONS.join(', ')}`,
			variance,
			[] as VarianceReason[]
		)
		.option('--note <text>', 'Variance detail (required for `other`)')
		.option('--skill <name>', 'AI skill used on the task (repeat)', collect, [] as string[])
		.addOption(new Option('--mode <mode>', 'AI usage mode').choices(USAGE_MODES))
		.option('--agent-minutes <minutes>', 'Agent execution time when the host does not record it', hours)
		.description('Record actual hours and variance reasons, then write the productivity record')
		.action(
			async (
				jiraKey: string,
				options: {
					role: EstimateRole;
					actual: number | null;
					variance: VarianceReason[];
					note?: string;
					skill: string[];
					mode?: AiUsageMode;
					agentMinutes?: number;
				}
			) => {
				const app = await getApp();
				const result = await app.orchestrator.productivity.close(jiraKey, {
					role: options.role,
					hours: options.actual,
					varianceReasons: options.variance,
					note: options.note,
					skills: options.skill,
					usageMode: options.mode,
					agentMinutes: options.agentMinutes,
				});
				printValue('Close Task', result);
			}
		);

	program
		.command('report')
		.argument('[jiraKey]')
		.option('--all', 'Combine every task in this workspace into one CSV and JSON file')
		.description('Write the productivity record (JSON and CSV) for a task or for the whole workspace')
		.action(async (jiraKey: string | undefined, options: { all?: boolean }) => {
			const app = await getApp();
			if (options.all) {
				printValue('Productivity Report', await app.orchestrator.productivity.reportAll());
				return;
			}
			if (!jiraKey) throw new InvalidArgumentError('Pass a Jira key, or --all.');
			printValue('Productivity Report', await app.orchestrator.productivity.report(jiraKey));
		});
}
