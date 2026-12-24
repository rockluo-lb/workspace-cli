import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { lockDir } from '../../core/state/write-lock.js';

type Notice = {
	rpc?: { id: string | number; reply: (result: object) => void };
	method: string;
	params: Record<string, unknown>;
};
const started = z.object({
	thread: z.object({ id: z.string().min(1), ephemeral: z.literal(true) }),
	cwd: z.string(),
	approvalPolicy: z.literal('on-request'),
	sandbox: z.object({
		type: z.literal('workspaceWrite'),
		networkAccess: z.literal(false),
		writableRoots: z.array(z.string()),
		excludeSlashTmp: z.literal(true),
		excludeTmpdirEnvVar: z.literal(true),
	}),
});
const turn = z.object({ turn: z.object({ id: z.string().min(1) }) });

export async function startCodex(
	root: string,
	stateRoot: string,
	key: string,
	token: string,
	notice: (event: Notice) => boolean | void,
	onExit: () => void,
	resume = false
) {
	const roots = [stateRoot, lockDir(stateRoot)];
	const { HOME, USER, PATH, TMPDIR, LANG, CODEX_HOME } = process.env;
	const bundled = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS';
	const searchPath = [PATH, HOME && path.join(HOME, '.local', 'bin'), process.platform === 'darwin' && bundled]
		.filter(Boolean)
		.join(path.delimiter);
	const child = spawn('codex', ['app-server', '--listen', 'stdio://'], {
		cwd: root,
		stdio: ['pipe', 'pipe', 'ignore'],
		env: {
			HOME,
			USER,
			PATH: searchPath,
			TMPDIR,
			LANG,
			CODEX_HOME,
			VIBE_STATE_ROOT: path.dirname(path.dirname(stateRoot)),
			VIBE_HOST_CONTROL: token,
		},
	});
	let seq = 0;
	const pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
	const failed = () => new Error('Codex 连接中断或请求失败。');
	const stopped = once(child, 'close')
		.catch(() => {})
		.then(() => {
			for (const request of pending.values()) request.reject(failed());
			pending.clear();
			onExit();
		});
	const close = async () => {
		child.stdin.end();
		const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
		await stopped;
		clearTimeout(timer);
	};
	const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
	const call = (method: string, params: object) => {
		const id = ++seq;
		return new Promise<unknown>((resolve, reject) => {
			if (!child.stdin.writable) return reject(failed());
			const timer = setTimeout(() => {
				reject(failed());
				void close();
			}, 30000);
			pending.set(id, {
				resolve: (value) => {
					clearTimeout(timer);
					resolve(value);
				},
				reject: (error) => {
					clearTimeout(timer);
					reject(error);
				},
			});
			send({ method, id, params });
		}).finally(() => pending.delete(id));
	};
	child.stdin.on('error', () => child.kill());
	createInterface({ input: child.stdout }).on('line', (line) => {
		try {
			const msg = JSON.parse(line);
			if (!msg.method) {
				const request = pending.get(msg.id);
				if (msg.error) request?.reject(failed());
				else request?.resolve(msg.result);
			} else if (msg.id !== undefined) {
				if (
					notice({
						method: msg.method,
						params: msg.params,
						rpc: { id: msg.id, reply: (result) => send({ id: msg.id, result }) },
					})
				)
					return;
				if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(msg.method))
					send({ id: msg.id, result: { decision: 'decline' } });
				else send({ id: msg.id, error: { code: -32601, message: 'Unsupported request' } });
				notice({ method: 'permissionDenied', params: {} });
			} else notice(msg);
		} catch {
			void close();
		}
	});
	try {
		await call('initialize', {
			capabilities: { experimentalApi: true },
			clientInfo: { name: 'vibe_host', version: '0.1.0' },
		});
		send({ method: 'initialized' });
		const config = {
			'sandbox_workspace_write.writable_roots': roots,
			'sandbox_workspace_write.network_access': false,
			'sandbox_workspace_write.exclude_tmpdir_env_var': true,
			'sandbox_workspace_write.exclude_slash_tmp': true,
		};
		const result = started.parse(
			await call('thread/start', {
				cwd: root,
				ephemeral: true,
				sandbox: 'workspace-write',
				approvalPolicy: 'on-request',
				config,
				developerInstructions: `Act as Vibe Lead only for ${key}. Use vibe skill and local Vibe CLI. ${resume ? 'This is an existing task. First run vibe resume ' + key + ' --json. Follow the current action without replaying accepted work or prior messages. Never initialize this task or assume previous workers are available.' : 'Initialize only this new issue from verified input.'} Never restart a run or change control files. Never inspect the dashboard, expose environment variables or request elevated permissions. Ask the human in Simplified Chinese when blocked. Never infer business consent from chat. Only submit a hosted approval when the controller supplies a confirmed decision. Reply in Simplified Chinese.`,
			})
		);
		if (
			result.cwd !== root ||
			result.sandbox.writableRoots.some((dir) => !roots.includes(dir)) ||
			roots.some((dir) => !result.sandbox.writableRoots.includes(dir))
		)
			throw failed();
		const threadId = result.thread.id;
		return {
			threadId,
			close,
			async start(text: string) {
				return turn.parse(await call('turn/start', { threadId, input: [{ type: 'text', text }] })).turn.id;
			},
			async interrupt(turnId: string) {
				await call('turn/interrupt', { threadId, turnId });
			},
		};
	} catch (error) {
		await close();
		throw error;
	}
}
