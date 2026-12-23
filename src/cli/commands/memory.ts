import type { Command } from 'commander';
import { json, text } from 'node:stream/consumers';
import { rewriteKnowledge } from '../../application/commands/publish-knowledge.js';
import { learningAction } from '../../contracts/learning.js';
import { operationSchema } from '../../contracts/palace.js';
import { choices } from '../../contracts/preferences.js';
import { roleSchema } from '../../core/contracts/brief-schema.js';
import { learning, listLessons, reviseLearning, setLessonStatus } from '../../core/memory/backend.js';
import { distill } from '../../core/memory/knowledge.js';
import { managePalace, palaceStatus } from '../../core/memory/palace.js';
import { preferences, propose, resolveProposal, undoPreference } from '../../core/memory/preferences.js';
import { recall } from '../../core/memory/retrieval.js';
import { profileSchema } from '../../core/routing/profile.js';
import { printValue } from '../runtime.js';

export function registerMemoryCommand(program: Command): void {
	const memory = program
		.command('memory')
		.description('List or review local lessons suggested after a finished task');

	const output = async (result: Promise<unknown>) => {
		console.log(JSON.stringify(await result, null, 2));
	};
	memory
		.command('rewrite')
		.description('Read the full project document or apply a host rewrite from stdin and link the final rule')
		.requiredOption('--workspace <id>')
		.requiredOption('--revision <revision>')
		.requiredOption('--target <file>')
		.option('--base <digest>', 'Apply the full replacement from stdin against this document version')
		.option('--lines <start:end>', 'Unique rule lines in the rewritten document, one-based inclusive')
		.action(async (options) => {
			if (!!options.lines !== !!options.base) throw Error('Use --base and --lines together.');
			await output(
				rewriteKnowledge(
					process.cwd(),
					options,
					options.base
						? { base: options.base, lines: options.lines, content: await text(process.stdin) }
						: undefined
				)
			);
		});
	memory
		.command('distill')
		.description('Propose reusable project knowledge from existing evidence (JSON array on stdin)')
		.option('--dry-run', 'Check proposals without saving')
		.action(async ({ dryRun }) => output(distill(process.cwd(), await json(process.stdin), !!dryRun)));
	memory
		.command('recall')
		.description('Explain a local role-specific memory selection')
		.requiredOption('--role <role>', roleSchema.options.join(', '))
		.requiredOption('--query <text>')
		.option('--files <paths...>')
		.option('--profile <profile>', 'quick, standard or complex', 'standard')
		.action(async ({ role, query, files, profile }) => {
			const result = await recall(process.cwd(), {
				role: roleSchema.parse(role),
				query,
				files: files ?? [],
				profile: profileSchema.parse(profile),
			});
			if (!result) throw Error('Enable this local library before previewing retrieval.');
			await output(Promise.resolve(result));
		});
	memory
		.command('learning')
		.description('Inspect independent findings, verified fixes and review history')
		.option('--check', 'Persist missing-file and dependency warnings')
		.option('--evidence <key>', 'Show unlinked evidence for one task')
		.action(async ({ check, evidence }) => {
			if (!evidence) return output(learning(process.cwd(), check));
			if (check) throw Error('Use --evidence without --check.');
			const items = await learning(process.cwd());
			const linked = new Set(items.filter((i) => i.knowledge).flatMap((i) => i.sources));
			const sources = items.filter(
				(i) =>
					!i.knowledge &&
					i.tasks.includes(evidence) &&
					!i.paused &&
					i.state !== 'rejected' &&
					i.status !== 'rejected' &&
					!linked.has(i.id)
			);
			console.log(
				JSON.stringify(
					sources.map(({ id, kind, text, suggestion, verified }) => ({
						id,
						kind,
						text,
						suggestion,
						verified: verified.includes(evidence),
					})),
					null,
					2
				)
			);
		});
	memory
		.command('revise')
		.description('Review a correction or report a counterexample')
		.requiredOption('--revision <digest>')
		.requiredOption('--action <action>', learningAction.options.join(', '))
		.option('--source <ref>', 'Local file, dependency name or confirmed counterexample reference')
		.action(({ revision, action, source }) => output(reviseLearning(process.cwd(), revision, action, source)));
	memory
		.command('preferences')
		.description('Inspect scoped preferences, pending decisions and history')
		.option('--topic <key>')
		.action(async ({ topic }: { topic?: string }) => {
			const view = await preferences(process.cwd());
			console.log(
				JSON.stringify(
					topic
						? Object.fromEntries(
								Object.entries(view).map(([key, items]) => [
									key,
									items.filter((item) => item.topic === topic),
								])
							)
						: view,
					null,
					2
				)
			);
		});
	memory
		.command('propose')
		.description('Propose a local preference for review')
		.requiredOption('--topic <key>')
		.requiredOption('--value <value>')
		.requiredOption('--source <event>')
		.option('--role <role>')
		.option('--task <key>')
		.action((options) => output(propose(process.cwd(), options)));
	memory
		.command('resolve')
		.description('Confirm one preference decision')
		.requiredOption('--revision <digest>')
		.requiredOption('--choice <choice>', choices.options.join(', '))
		.action(({ revision, choice }) => output(resolveProposal(process.cwd(), revision, choice)));
	memory
		.command('undo')
		.description('Restore the previous preference version or archive the first')
		.requiredOption('--revision <digest>')
		.action(({ revision }) => output(undoPreference(process.cwd(), revision)));
	const preview = async () => {
		console.log(JSON.stringify(await palaceStatus(process.cwd()), null, 2));
	};
	memory.command('status').description('Preview the current binding, libraries and legacy migration').action(preview);
	for (const action of operationSchema.options) {
		const cmd = memory.command(action).description(
			{
				bind: 'Confirm the project identity',
				migrate: 'Preview legacy import, or apply with --revision',
				enable: 'Switch lesson management to the verified library',
				rollback: 'Export changes and restore legacy management',
			}[action]
		);
		if (action === 'migrate') cmd.option('--revision <digest>', 'Apply this preview');
		else cmd.requiredOption('--revision <digest>', 'Revision from the latest memory status');
		cmd.action(async ({ revision }: { revision?: string }) => {
			if (!revision) return preview();
			console.log(JSON.stringify(await managePalace(process.cwd(), action, revision), null, 2));
		});
	}
	memory.action(async () => {
		printValue('Lessons', await listLessons(process.cwd()));
	});

	memory
		.command('approve')
		.requiredOption('--id <id>', 'Lesson id')
		.action(async (options: { id: string }) => {
			printValue('Approve Lesson', await setLessonStatus(process.cwd(), options.id, 'approved'));
		});

	memory
		.command('reject')
		.requiredOption('--id <id>', 'Lesson id')
		.action(async (options: { id: string }) => {
			printValue('Reject Lesson', await setLessonStatus(process.cwd(), options.id, 'rejected'));
		});
}
