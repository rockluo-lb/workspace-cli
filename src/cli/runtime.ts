import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../core/create-app.js';
import type { StateBaseInit } from '../core/shared/state-paths.js';
import type { ResumeResult, ReviewResult } from '../core/shared/types.js';
import { output } from './output.js';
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
	if (output.json) output.records.push({ title, value });
	else process.stdout.write(renderValueScreen(title, value));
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
	if (output.json) return printValue('Task Files', files);
	process.stdout.write(
		'任务资料 · 直接只读文件，禁止通过浏览器、截图或网页接口查询流程状态。\n' +
			JSON.stringify(files, null, 2) +
			'\n'
	);
}

const guidance = {
	base: ['ASK_USER', '请直接向用户提问，禁止默认选择当前分支。'],
	context: ['CONTINUE', '核对验收条件并制定计划。仅要求初始化时，报告初始化结果后结束。'],
	decision: [
		'ASK_USER',
		'宿主先读取当前决策，再通过提问工具说明范围、风险和建议，等待用户明确答复。由宿主执行命令。',
	],
	target: ['ASK_USER', '请确认唯一可写项目和只读参考项目。仅在用户明确确认后由宿主使用 --confirm-target。'],
	revise: ['CONTINUE', '用户已要求调整，按修改意见修订计划并重新提交，不得批准旧方案。'],
	clarify: ['ASK_USER', '列出尚未解决的具体问题及建议，向用户提问。收到答复后更新规格和计划，重新评审。'],
	advance: ['CONTINUE', '本轮直接执行已授权的下一步。进度更新不结束本轮，不要等待用户说继续。'],
	wait: ['WAIT_WORKER', '宿主等待当前执行者返回并接收结果。不要重复派发或让用户催办。'],
	recover: ['RECOVER', '保留现有工作，先处理可恢复问题。确需用户输入时提出具体问题。'],
	stopped: ['STOP', '任务已终止。未经明确授权不要重启。'],
	delivery: ['DELIVER', '汇报交付结果、验收证据和遗留问题。发布需要明确授权。'],
} as const;

export function guideLead(stage: keyof typeof guidance, action?: string) {
	const [state, instruction] = guidance[stage];
	if (output.json) {
		output.lead = { state, instruction, action };
		return;
	}
	process.stdout.write(`Lead · ${state} · ${instruction}${action ? ' ' + action : ''}\n`);
}

export function guideDecision(decision: NonNullable<ResumeResult['decision']>) {
	if (decision.action === 'revise') return guideLead('revise', decision.nextAction);
	if (decision.action === 'clarify') return guideLead('clarify', decision.reasons.join(' / '));
	guideLead('decision', decision.nextAction);
}

export function guideResume(result: ResumeResult) {
	if (result.devSession) printValue('Dev Session', result.devSession);
	if (result.actionKind === 'base') return guideLead('base', result.nextAction);
	if (result.status === 'aborted') return guideLead('stopped');
	if (result.decision) return guideDecision(result.decision);
	if (result.actionKind === 'wait') return guideLead('wait');
	if (result.actionKind === 'recover' || (result.status === 'failed' && !result.actionKind))
		return guideLead('recover');
	guideLead(result.status === 'context_ready' ? 'context' : 'advance');
}

export function guideReview({ review, nextAction }: ReviewResult) {
	if (review.needsDecision) return guideLead('decision', nextAction);
	if (!review.approved && review.openQuestions.length) return guideLead('clarify');
	guideLead('advance', nextAction);
}

// Reading guidance after a successful write must never trigger a replay.
export async function printAfterWrite(app: QueryContext, key: string, title: string, value: object) {
	const next = await app.orchestrator.resumeTask(key).catch(() => undefined);
	printValue(title, { ...value, nextAction: next?.nextAction ?? `vibe resume ${key}` });
	if (next) guideResume(next);
	else guideLead('recover', `写入已成功，仅重试 vibe resume ${key}。`);
}
