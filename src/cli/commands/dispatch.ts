import { InvalidArgumentError, Option, type Command } from 'commander';
import fs from 'fs-extra';
import type { BriefRole } from '../../core/shared/types.js';
import type { AppContext } from '../runtime.js';
import { guideLead, printAfterWrite, printValue } from '../runtime.js';
import { workflowInput } from '../workflow-files.js';

export function registerDispatchCommands(program: Command, getApp: () => Promise<AppContext>) {
	program
		.command('dispatch')
		.argument('<jiraKey>')
		.addOption(
			new Option('--attempt <id>', 'Existing attempt returned by vibe brief').conflicts([
				'role',
				'step',
				'note',
				'takeover',
				'replaceStoppedReviewer',
			])
		)
		.addOption(
			new Option('--role <role>', 'Build a fresh brief before registration').choices([
				'coding',
				'plan-review',
				'branch-review',
				'verify',
			])
		)
		.option('--step <number>', 'Step number for --role coding', Number)
		.option(
			'--note <text>',
			'Lead instruction for a new brief (repeatable)',
			(value: string, previous: string[] = []) => [...previous, value]
		)
		.option('--takeover <attempt>', 'Continue inspected in-scope edits from a stopped coding attempt')
		.option(
			'--replace-stopped-reviewer <oldId>',
			'Transfer a confirmed stopped reviewer to this fresh review session before building its brief'
		)
		.requiredOption('--session <id>', 'Session or agent ID of the host-created worker')
		.description('Register a waiting worker using an existing attempt or a new role brief')
		.action(
			async (
				key: string,
				options: {
					attempt?: string;
					replaceStoppedReviewer?: string;
					takeover?: string;
					role?: Exclude<BriefRole, 'lead'>;
					step?: number;
					note?: string[];
					session: string;
				}
			) => {
				if (!options.session.trim()) throw new InvalidArgumentError('A waiting session is required');
				const { portable } = (await getApp()).orchestrator;
				if (options.attempt) {
					await portable.dispatch(key, options.attempt, options.session);
					printValue('Register Dispatch', await portable.activeBrief(key));
					guideLead(
						'wait',
						'Send templatePath (fill only its template object) and focusPath (jsonPath on demand) or deltaPath with retained context. Include recoveryPath on handover. Save exact returned JSON to resultDraftPath or pass it via --from - on stdin. CLI owns report.md.'
					);
					return;
				}
				if (!options.role) throw new InvalidArgumentError('Supply --attempt or --role');
				if (
					options.role === 'coding'
						? options.step === undefined || !Number.isSafeInteger(options.step) || options.step < 1
						: options.step !== undefined
				)
					throw new InvalidArgumentError('Only --role coding requires a positive --step');
				if (options.replaceStoppedReviewer !== undefined) {
					if (
						!['plan-review', 'branch-review'].includes(options.role) ||
						options.takeover ||
						!options.replaceStoppedReviewer.trim()
					)
						throw new InvalidArgumentError('Only a fresh review can replace a stopped reviewer');
					await portable.replaceReviewer(
						key,
						options.session,
						options.note?.join(' ') || 'Previous reviewer unavailable in host',
						true,
						options.replaceStoppedReviewer
					);
				}
				const brief = await portable.buildBrief(key, {
					role: options.role,
					stepId: options.step,
					notes: options.note,
					takeover: options.takeover,
				});
				const dispatch = await portable.dispatch(key, brief.attemptId, options.session).catch((error) => {
					console.error(
						`Brief ${brief.attemptId} retained. Check vibe resume ${key} before sending any work.`
					);
					throw error;
				});
				printValue('Register Dispatch', { ...brief, ...dispatch });
				guideLead(
					'wait',
					'Send templatePath (fill only its template object) and focusPath (jsonPath on demand) or deltaPath with retained context. Include recoveryPath on handover. Save exact returned JSON to resultDraftPath or pass it via --from - on stdin. CLI owns report.md.'
				);
			}
		);
	program
		.command('finish <key>')
		.requiredOption('--from <path>', 'Assigned resultDraftPath or - for stdin')
		.description('Accept a coding result and commit only a passing checked step')
		.action(async (key: string, options: { from: string }) => {
			const app = await getApp();
			const { portable } = app.orchestrator;
			const active = await portable.activeBrief(key);
			if (!active?.step)
				throw Error('Finish needs an active coding dispatch. Check vibe resume ' + key + ' before retrying.');
			const receipt = await portable.acceptFile(
				key,
				await fs.readFile(await workflowInput(app, active.resultDraftPath, options.from))
			);
			if (receipt.verdict !== 'pass') return printAfterWrite(app, key, 'Accept Result', receipt);
			printValue('Accept Result', receipt);
			try {
				const commit = await app.orchestrator.commitStep(key, active.step);
				await printAfterWrite(app, key, 'Commit Step ' + active.step, commit);
			} catch (error) {
				guideLead(
					'recover',
					'Result accepted. Do not resubmit it. Inspect vibe recover ' +
						key +
						' --json and retry only the pending commit when safe.'
				);
				throw error;
			}
		});
	program
		.command('result')
		.argument('<jiraKey>')
		.requiredOption('--from <path>', 'Assigned resultDraftPath or - for stdin')
		.description('Validate and retain the active role result')
		.action(async (key: string, options: { from: string }) => {
			const app = await getApp();
			const active = await app.orchestrator.portable.activeBrief(key);
			if (!active) throw Error('No active dispatch. Check vibe resume ' + key);
			const receipt = await app.orchestrator.portable.acceptFile(
				key,
				await fs.readFile(await workflowInput(app, active.resultDraftPath, options.from))
			);
			await printAfterWrite(app, key, 'Accept Result', receipt);
		});
	program
		.command('dispatch-cancel')
		.argument('<jiraKey>')
		.option('--stopped', 'Confirm the host worker has already stopped')
		.option('--reason <text>', 'Reason retained with the cancelled attempt')
		.description('Release a stopped worker so a fresh attempt can be dispatched')
		.action(async (key: string, options: { stopped?: boolean; reason?: string }) => {
			const app = await getApp();
			await printAfterWrite(
				app,
				key,
				'Cancel Dispatch',
				await app.orchestrator.portable.cancel(key, options.stopped ?? false, options.reason)
			);
		});
	program
		.command('reviewer-replace')
		.argument('<jiraKey>')
		.requiredOption('--session <id>', 'Replacement native reviewer session')
		.requiredOption('--reason <text>', 'Reason the current reviewer cannot continue')
		.option('--stopped', 'Confirm the old reviewer has stopped')
		.description('Record an explicit reviewer handoff')
		.action(async (key: string, options: { session: string; reason: string; stopped?: boolean }) => {
			const app = await getApp();
			await printAfterWrite(
				app,
				key,
				'Replace Reviewer',
				await app.orchestrator.portable.replaceReviewer(
					key,
					options.session,
					options.reason,
					options.stopped ?? false
				)
			);
		});
}
