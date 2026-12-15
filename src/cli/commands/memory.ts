import type { Command } from 'commander';
import { operationSchema } from '../../contracts/palace.js';
import { listLessons, setLessonStatus } from '../../core/memory/backend.js';
import { managePalace, palaceStatus } from '../../core/memory/palace.js';
import { printValue } from '../runtime.js';

export function registerMemoryCommand(program: Command): void {
	const memory = program
		.command('memory')
		.description('List or review local lessons suggested after a finished task');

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
