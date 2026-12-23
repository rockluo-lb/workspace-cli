import type { Command } from 'commander';
import fs from 'fs-extra';
import { suggestedChecks } from '../../core/execution/test-scope.js';
import { parsePlanAmendment, parsePlanDraft } from '../../core/planning/planner.js';
import type { AppContext } from '../runtime.js';
import { guideDecision, guideLead, guideReview, printValue } from '../runtime.js';
import { draftPaths, workflowInput } from '../workflow-files.js';

export function registerPlanCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('plan')
		.argument('<jiraKey>')
		.requiredOption('--from <file>', 'Assigned plan-draft.json, amendment.json or - for stdin')
		.option('--no-review', 'Defer the automatic plan diagnostic')
		.option('--amend', 'Append trace records and follow-up steps to the existing plan')
		.description('Generate a step-by-step execution plan')
		.action(async (jiraKey: string, options: { from: string; amend?: boolean; review: boolean }) => {
			const app = await getApp();
			const paths = draftPaths(app, jiraKey);
			const raw = await fs.readJson(
				await workflowInput(app, options.amend ? paths.amendmentPath : paths.planDraftPath, options.from)
			);
			const result = options.amend
				? await app.orchestrator.amendPlan(jiraKey, parsePlanAmendment(raw))
				: await app.orchestrator.generatePlan(jiraKey, {
						draft: parsePlanDraft(raw),
					});
			printValue('Generate Plan', result);
			const suggestions = result.plan.steps
				.filter((step) => step.status === 'pending')
				.map((step) => ({
					step: step.id,
					additionalCommands: suggestedChecks(
						step.expectedFiles,
						step.verifyCommands,
						app.config.verify.taskCommands
					),
				}))
				.filter((item) => item.additionalCommands.length);
			if (suggestions.length) printValue('Optional step checks', suggestions);
			if (options.review && !result.decision) {
				try {
					const diagnostic = await app.orchestrator.reviewPlan(jiraKey);
					printValue('Review Plan', diagnostic);
					await guideReview(app, diagnostic);
				} catch (error) {
					console.error(`Plan saved. Retry diagnostics with vibe review ${jiraKey}.`);
					throw error;
				}
			} else if (result.decision) guideDecision(result.decision);
			else guideLead('advance', `vibe review ${jiraKey}`);
		});
}
