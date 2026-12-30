import type { Command } from 'commander';
import { spawn } from 'node:child_process';
import { confirmDashboardDecision } from '../dashboard-confirmation.js';

export function registerDashboardCommand(program: Command) {
	program
		.command('dashboard [jiraKey]')
		.description(
			'Open the local dashboard with approvals enabled. Feedback and fixes require an interactive terminal.'
		)
		.option('--port <port>', 'Loopback port', '8787')
		.option('--dev', 'Include local Mock Playground tasks and project memory')
		.option('--no-open', 'Print the link without opening a browser')
		.action(
			async (
				key: string | undefined,
				options: {
					port: string;
					open: boolean;
					dev?: boolean;
				}
			) => {
				const port = Number(options.port);
				if (!/^\d+$/.test(options.port) || port < 1 || port > 65535)
					throw Error('Choose a --port between 1 and 65535.');
				const { startDashboard } = await import('../../server/index.js');
				const service = await startDashboard(
					process.cwd(),
					port,
					key?.toUpperCase(),
					confirmDashboardDecision,
					{
						dev: options.dev,
						feedback: !!process.stdin.isTTY && !!process.stdout.isTTY,
					}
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
