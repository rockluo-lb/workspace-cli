import type { Command } from 'commander';
import { memoryNotice, recallForTask } from '../../core/memory/brief-memory.js';
import { plain } from '../output.js';
import type { QueryContext } from '../runtime.js';
import { guideResume, printTaskFiles, printValue } from '../runtime.js';
import { requireTaskEntry } from '../task-entry.js';

export function registerResumeCommand(program: Command, getApp: () => Promise<QueryContext>): void {
	program
		.command('resume')
		.argument('<jiraKey>')
		.description('Show the next recommended action for a task')
		.action(async (jiraKey: string) => {
			const app = await getApp();
			const progress = await requireTaskEntry(app, jiraKey);
			const result = await app.orchestrator.resumeTask(jiraKey);
			printValue('Resume Task', result);
			if (result.actionKind === 'wait')
				printValue('Active Dispatch', await app.orchestrator.portable.activeBrief(jiraKey));
			await printTaskFiles(app, jiraKey);
			if (process.env.VIBE_MEMORY_RETRIEVAL !== '0') {
				try {
					const [issue, plan] = await Promise.all([
						app.taskStore.loadIssue(jiraKey),
						app.taskStore.loadPlan(jiraKey),
					]);
					if (issue) {
						const memory = await recallForTask(
							process.cwd(),
							issue,
							progress,
							{ role: 'lead' },
							plan ?? undefined
						);
						if (memory) printValue('Lead Memory', { notice: memoryNotice, ...memory });
						else plain('当前目录未启用匹配的本地记忆库，沿用本次任务记录。\n');
					}
				} catch {
					console.warn('本地记忆暂不可读，沿用本次任务记录。');
				}
			}
			guideResume(result);
		});
}
