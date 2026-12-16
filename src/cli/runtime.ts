import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../core/create-app.js';
import type { StateBaseInit } from '../core/shared/state-paths.js';
import { renderValueScreen } from './render.js';

export type QueryContext = Omit<AppContext, 'stateBase'>;
export type AppContext = Awaited<ReturnType<typeof createApp>>;

export function createAppLoader(rootDir: string) {
	let cached: Promise<AppContext> | null = null;
	return async (stateBase?: StateBaseInit): Promise<AppContext> => {
		cached ??= createApp(rootDir, stateBase);
		return cached;
	};
}

export function printValue(title: string, value: unknown): void {
	process.stdout.write(renderValueScreen(title, value));
}
export async function taskFiles(app: QueryContext, key: string) {
	const dir = app.taskStore.taskDir(key);
	const files: Record<string, string> = {};
	for (const name of ['issue.json', 'plan.json', 'progress.json', 'reports/context.md']) {
		const file = path.join(dir, name);
		const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== 'ENOENT') throw error;
		});
		if (stat?.isFile()) files[name] = file;
	}
	return files;
}

export async function printTaskFiles(app: QueryContext, key: string) {
	const files = await taskFiles(app, key);
	process.stdout.write(
		'任务资料 · 直接只读文件，禁止通过浏览器、截图或网页接口查询流程状态。\n' +
			JSON.stringify(files, null, 2) +
			'\n'
	);
}

const guidance = {
	context: '核对验收条件，继续制定计划。若仅获授权初始化，请询问用户是否继续制定计划。',
	decision:
		'宿主在目标项目运行 vibe decision KEY 查看待决策事项，用提问工具向用户说明选项、影响和建议，等待对话回复。明确同意后由宿主执行当前决策命令并继续，Strict 需可信签名。要求调整则修订后重问。不要让用户执行命令，不得自行批准。',
	advance: '向用户说明阶段结果和下一步。已获授权且无阻塞时继续推进。需要暂停时，请先向用户提出具体问题和建议选项。',
	delivery: '汇报验收证据和遗留问题，询问尚未确定的交付选择。发布需要明确授权。',
};

export function guideLead(stage: keyof typeof guidance) {
	process.stdout.write(`Lead · ${guidance[stage]}\n`);
}

// Guidance is best-effort after a durable action. A read failure must never trigger a replay.
export function nextAfterWrite(app: QueryContext, key: string) {
	return app.orchestrator.resumeTask(key).then(
		(result) => result.nextAction,
		() => `vibe resume ${key}`
	);
}
