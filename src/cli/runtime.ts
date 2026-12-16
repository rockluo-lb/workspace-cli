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
const guidance = {
	context: '核对验收条件，继续制定计划。若仅获授权初始化，请询问用户是否继续制定计划。',
	decision: '向用户说明选项、影响与建议，明确询问是否接受或需要调整。需审批时等待正式确认，不得代签。',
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
