import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../core/create-app.js';
import type { StateBaseInit } from '../core/shared/state-paths.js';
import type { ResumeResult, ReviewResult } from '../core/shared/types.js';
import { requirementFile } from '../core/state/task-store.js';
import { output } from './output.js';
import { renderValueScreen } from './render.js';
import { draftPaths } from './workflow-files.js';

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
	for (const name of [
		requirementFile,
		'plan.json',
		'progress.json',
		'host-usage.json',
		'repo-context.json',
		'plan-draft.json',
		'amendment.json',
		'materials.json',
	]) {
		const file = path.join(dir, name);
		const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== 'ENOENT') throw error;
		});
		if (stat?.isFile()) files[name] = file;
	}
	return Object.keys(files).length ? { ...files, ...draftPaths(app, key) } : files;
}

export async function printTaskFiles(app: QueryContext, key: string) {
	const files = await taskFiles(app, key);
	if (output.json) return printValue('Task Files', files);
	process.stdout.write(
		'Task files: read local files directly. Never inspect workflow state through a browser, screenshots or web APIs.\n' +
			JSON.stringify(files, null, 2) +
			'\n'
	);
}

const guidance = {
	create: ['CREATE_WORKER', 'Prepare a waiting worker for this assignment and dispatch it.'],
	resume: ['RESUME_WORKER', 'Continue the assigned native session with the new brief.'],
	repaired: [
		'FIX_COMPLETE',
		'Report the local repair and its evidence. Delivery still needs current review and verification.',
	],
	repair: ['FIX', 'Repair directly or resume the existing Dev. Do not start another worker.'],
	fix: ['FIX', 'Inspect the findings, register the repair and follow the returned action.'],
	base: ['ASK_USER', 'Ask the user for the base branch. Never assume the current branch.'],
	context: [
		'CONTINUE',
		'Read applicable project guidance, check acceptance criteria and prepare a plan. If the user only requested initialization, report the result and stop.',
	],
	decision: [
		'ASK_USER',
		'Read the pending decision. Use question.options verbatim in the host question tool. Put scope, risks and recommendation in the question, never in the approval label. For a displayed approval, also wait once with vibe decision KEY --wait APPROVAL_ID --json when concurrent replies are supported. Recheck with vibe resume before recording an explicit chat answer. Never repeat a recorded approval.',
	],
	target: [
		'ASK_USER',
		'Confirm the only writable project and the read-only reference. Use --confirm-target only after explicit confirmation.',
	],
	revise: ['CONTINUE', 'Revise and resubmit the plan as requested. Do not approve the old plan.'],
	clarify: [
		'ASK_USER',
		'Ask about unresolved questions and give recommendations. Update the spec and plan after the reply, then repeat review.',
	],
	advance: [
		'CONTINUE',
		'Continue the authorized next action in this turn. Do not pause after a progress update or wait for a continue message.',
	],
	pending: [
		'ASK_USER',
		'The decision remains pending. Keep the original question open. Do not infer consent, repeat the question or loop on timeouts.',
	],
	wait: [
		'WAIT_WORKER',
		'Wait for the assigned worker and accept its result. Avoid duplicate dispatches or asking the user to intervene.',
	],
	recover: [
		'RECOVER',
		'Preserve existing work and try safe recovery. Ask a specific question only if user input is required.',
	],
	stopped: ['STOP', 'The task was aborted. Restart only with explicit authorization.'],
	delivery: [
		'DELIVER',
		'Report the delivery, acceptance evidence and outstanding issues. Publishing requires explicit authorization.',
	],
} as const;

export function guideLead(stage: keyof typeof guidance, action?: string, worker?: ResumeResult['devSession']) {
	const [state, guidanceText] = guidance[stage];
	const instruction = 'Always reply to the user in Simplified Chinese. ' + guidanceText;
	if (output.json) {
		output.lead = { state, instruction, action, requiresUser: state === 'ASK_USER', worker };
		return;
	}
	process.stdout.write(`Lead · ${state} · ${instruction}${action ? ' ' + action : ''}\n`);
}

function decisionGuide(decision: NonNullable<ResumeResult['decision']>): Parameters<typeof guideLead> {
	if (decision.action === 'revise') return ['revise', decision.nextAction];
	if (decision.action === 'clarify') return ['clarify', decision.reasons.join(' / ')];
	return ['decision', decision.nextAction];
}

export function resumeGuide(result: ResumeResult): Parameters<typeof guideLead> {
	if (result.actionKind === 'delivery') return ['delivery'];
	if (result.actionKind === 'ask') return ['clarify', result.nextAction, result.worker];
	if (result.actionKind === 'revise') return ['revise', result.nextAction];
	if (result.actionKind === 'repair') return ['repair', result.nextAction];
	if (result.actionKind === 'fix') return ['fix', result.nextAction];
	if (result.actionKind === 'retry') return ['recover', result.nextAction, result.worker];
	const worker = result.devSession ?? result.worker;
	if (worker) {
		return [worker.action === 'RESUME' ? 'resume' : 'create', result.nextAction, worker];
	}
	if (result.actionKind === 'base') return ['base', result.nextAction];
	if (result.status === 'aborted') return ['stopped'];
	if (result.decision) return decisionGuide(result.decision);
	if (result.actionKind === 'wait') return ['wait', result.nextAction];
	if (result.actionKind === 'recover' || (result.status === 'failed' && !result.actionKind))
		return ['recover', result.nextAction, result.worker];
	return [result.status === 'context_ready' ? 'context' : 'advance', result.nextAction];
}

export function guideDecision(decision: NonNullable<ResumeResult['decision']>) {
	guideLead(...decisionGuide(decision));
}

export function guideResume(result: ResumeResult) {
	const guide = resumeGuide(result);
	if (!output.json && (guide[0] === 'resume' || guide[0] === 'create')) printValue('Worker', guide[2]);
	guideLead(...guide);
}

export async function guideReview(app: QueryContext, { jiraKey, review, nextAction }: ReviewResult) {
	if (review.needsDecision) return guideLead('decision', nextAction);
	if (!review.approved && review.openQuestions.length)
		return guideLead('clarify', review.openQuestions.map((q) => q.prompt).join(' / '));
	await guideNext(app, jiraKey);
}

// Reading guidance after a successful write must never trigger a replay.
export async function printAfterWrite(app: QueryContext, key: string, title: string, value: object) {
	return guideNext(app, key, title, value);
}
export async function guideNext(app: QueryContext, key: string, title?: string, value?: object) {
	const next = await app.orchestrator.resumeTask(key).catch(() => undefined);
	if (title) printValue(title, { ...value, nextAction: next?.nextAction ?? `vibe resume ${key}` });
	if (next) guideResume(next);
	else guideLead('recover', `The write succeeded. Retry only vibe resume ${key}.`);
}
