import type { Command } from 'commander';
import { spawn } from 'node:child_process';
import { AppError } from '../../core/shared/errors.js';

export function registerDashboardCommand(program: Command) {
	program
		.command('dashboard [jiraKey]')
		.description('Open the local dashboard to inspect tasks, delete local records and manage user Skills')
		.option('--workspace <id>', 'Choose a workspace ID when a Jira key occurs in multiple projects')
		.option('--port <port>', 'Loopback port', '8787')
		.option('--allow-approvals', 'Allow ordinary decisions with interactive terminal confirmation')
		.option('--allow-feedback', 'Enable terminal-confirmed AC feedback and in-scope fixes')
		.option('--allow-host', 'Enable one local Codex Lead for a new or idle existing task in the current project')
		.option('--no-open', 'Print the link without opening a browser')
		.action(
			async (
				key: string | undefined,
				options: {
					workspace?: string;
					port: string;
					open: boolean;
					allowApprovals?: boolean;
					allowFeedback?: boolean;
					allowHost?: boolean;
				}
			) => {
				const port = Number(options.port);
				if (!/^\d+$/.test(options.port) || port < 1 || port > 65535)
					throw Error('Choose a --port between 1 and 65535.');
				const { startDashboard } = await import('../../server/index.js');
				const writes = options.allowApprovals || options.allowFeedback;
				if (writes && (!process.stdin.isTTY || !process.stdout.isTTY))
					throw new AppError(
						'CAPABILITY_UNAVAILABLE',
						'Decision and feedback permissions require an interactive terminal.'
					);
				const confirm = writes
					? (await import('../dashboard-confirmation.js')).confirmDashboardDecision
					: undefined;
				const service = await startDashboard(
					process.cwd(),
					port,
					key?.toUpperCase(),
					confirm,
					{
						approvals: !!options.allowApprovals,
						feedback: !!options.allowFeedback,
					},
					options.workspace,
					options.allowHost
				);
				process.stdout.write('Vibe Dashboard · one-time link (private)\n' + service.url + '\nCtrl+C to stop\n');
				const stop = async () => {
					process.off('SIGINT', stop);
					process.off('SIGTERM', stop);
					await service.close();
				};
				process.once('SIGINT', stop);
				process.once('SIGTERM', stop);
				if (options.open) {
					const fallback = () => process.stderr.write('Open the link above in your browser.\n');
					const child =
						process.platform === 'win32'
							? spawn('rundll32', ['url.dll,FileProtocolHandler', service.url], { stdio: 'ignore' })
							: spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [service.url], {
									stdio: 'ignore',
								});
					child
						.once('error', fallback)
						.once('exit', (code) => {
							if (code) fallback();
						})
						.unref();
				}
			}
		);
}
