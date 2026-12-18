import type { Command } from 'commander';
import { AppError } from '../../core/shared/errors.js';
import type { AppContext } from '../runtime.js';
import { guideLead, printValue } from '../runtime.js';
import { printTodoSummary } from './todo.js';

export function registerPrCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('pr')
		.argument('<jiraKey>')
		.description('Generate a PR draft report')
		.action(async (jiraKey: string) => {
			const app = await getApp();
			const blockers = await printTodoSummary(app, jiraKey);
			if (blockers.length) {
				guideLead(
					'recover',
					'Resolve blocking TODOs. Ask about unresolved choices, verify fixes and archive with evidence before delivery.'
				);
				throw new AppError(
					'TASK_NOT_VERIFIED',
					'Blocking TODOs: ' + blockers.map((item) => item.id).join(', ')
				);
			}
			const result = await app.orchestrator.preparePR(jiraKey);
			printValue('Prepare PR', result);
			guideLead('delivery');
		});
}
