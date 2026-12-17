import type { Command } from 'commander';
import fs from 'fs-extra';
import path from 'node:path';
import { parsePlanAmendment, parsePlanDraft } from '../../core/planning/planner.js';
import type { AppContext } from '../runtime.js';
import { guideLead, guideReview, printValue } from '../runtime.js';

export function registerPlanCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('plan')
		.argument('<jiraKey>')
		.option('--from <file>', 'Import the plan from a JSON file instead of generating it')
		.option('--no-review', 'Defer the automatic portable plan diagnostic')
		.option('--amend', 'Append trace records and follow-up steps to the existing strict plan')
		.description('Generate a step-by-step execution plan')
		.action(async (jiraKey: string, options: { from?: string; amend?: boolean; review: boolean }) => {
			if (options.amend && !options.from) throw new Error('--amend requires --from <file>');
			const app = await getApp();
			const raw = options.from ? await fs.readJson(path.resolve(options.from)) : undefined;
			const result = options.amend
				? await app.orchestrator.amendPlan(jiraKey, parsePlanAmendment(raw))
				: await app.orchestrator.generatePlan(jiraKey, {
						draft: options.from ? parsePlanDraft(raw) : undefined,
					});
			printValue('Generate Plan', result);
			if (options.review && !result.decision && (await app.taskStore.loadProgress(jiraKey))?.portable) {
				try {
					const diagnostic = await app.orchestrator.reviewPlan(jiraKey);
					printValue('Review Plan', diagnostic);
					guideReview(diagnostic);
				} catch (error) {
					console.error(`Plan saved. Retry diagnostics with vibe review ${jiraKey}.`);
					throw error;
				}
			} else if (result.decision) guideLead('decision', result.decision.nextAction);
			else guideLead('advance', `vibe review ${jiraKey}`);
		});
}
