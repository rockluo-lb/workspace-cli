import { renderSpec } from '../../../core/contracts/task-spec.js';
import type { ExecutionPlan, ProgressState } from '../../../core/shared/types.js';
import { readUsage } from '../../../core/state/host-usage.js';
import { decisionActions, type Activity } from '../activity.js';
import { activityTodos } from '../todos.js';
export function decisionDetails(task: Activity, enabled: boolean) {
	const { p, pending, dispatched } = task;
	const availableActions = decisionActions(task, enabled);
	const change = p.human?.changes?.at(-1);
	let instruction = '请在宿主对话中回复本次决策，由宿主记录并继续。';
	if (availableActions.includes('approve')) instruction = '在此提交理由，然后在启动工作台的终端确认。';
	else if (change && !change.revisedAt) instruction = '已要求调整，等待负责人修订计划后重新评审。';
	else if (!pending?.digest) instruction = '请先澄清问题，再更新规格和计划。';
	else if (dispatched) instruction = '请等待当前派发结束后再确认。';

	return {
		availableActions,
		pendingDecision: pending && {
			...pending,
			instruction,
		},
	};
}

export function planDetails(plan: ExecutionPlan) {
	const steps = plan.steps ?? [];
	return {
		summary: plan.summary,
		spec: renderSpec(plan.spec && { ...plan.spec, deviations: undefined }, 'zh-CN'),
		risks: plan.risks ?? [],
		steps,
		choices: [
			...(plan.assumptions ?? []),
			...(plan.decisions ?? []).map((d) => d.question + ' → ' + d.answer),
			...(plan.requirementRevisions ?? []).map((d) => d.decision + ' · ' + d.rationale),
		],
		scope: [
			...new Set([
				...steps.flatMap((s) => s.expectedFiles),
				...(plan.sharedImpacts ?? []).flatMap((i) => [i.interface, ...i.affectedCallers]),
			]),
		],
	};
}

export function taskScores(p: ProgressState) {
	const scores = [];
	if (p.lastUncertaintyScore !== undefined) scores.push('计划评审 · 不确定性评分 ' + p.lastUncertaintyScore);
	if (p.lastRiskScore !== undefined) scores.push('代码评审 · 风险评分 ' + p.lastRiskScore);

	return scores;
}
export async function localRecords(task: Activity) {
	const { dir, runId, files, warnings } = task;
	const usage =
		runId && files.has('host-usage.json')
			? await readUsage(dir, runId).catch(() => {
					warnings.push('工具使用记录暂不可读。');
					return undefined;
				})
			: undefined;
	const todos = await activityTodos(task).catch(() => {
		warnings.push('待办记录暂不可读，已暂停清单操作，请检查本机归档文件。');
		return [];
	});

	return { usage, todos };
}
