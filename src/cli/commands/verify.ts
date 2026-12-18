import type { Command } from 'commander';
import { plain } from '../output.js';
import type { AppContext } from '../runtime.js';
import { printValue } from '../runtime.js';

export function registerVerifyCommand(program: Command, getApp: () => Promise<AppContext>): void {
	program
		.command('verify')
		.argument('<jiraKey>')
		.description('Run task-level verification commands')
		.action(async (jiraKey: string) => {
			const app = await getApp();
			const result = await app.orchestrator.verifyTask(jiraKey);
			printValue('Verify Task', result);
			plain(
				`验证命令执行完毕。被派发的验证者将验收证据和结果交还宿主，宿主接收后继续。独立执行时运行 vibe resume ${jiraKey}。\n`
			);
		});
}
