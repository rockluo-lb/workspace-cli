import type { Task } from '../../../contracts/dashboard.js';
import { renderSpec } from '../../../core/contracts/task-spec.js';
import type { ExecutionPlan, ProgressState } from '../../../core/shared/types.js';
import { decisionActions, type Activity } from '../../queries/activity.js';
export function decisionDetails(task: Activity, enabled: boolean) {
	const { p, pending, dispatched } = task;
	const availableActions = decisionActions(task, enabled);
	const change = p.human?.changes?.at(-1);
	let instruction =
		'当前项目未开启面板审批。可在原宿主对话中答复，或使用 vibe dashboard ' +
		task.key +
		' --allow-approvals 打开该项目。';
	if (availableActions.includes('approve')) instruction = '确认后将写入本次任务，等待中的宿主可读取决定并继续。';
	else if (change && !change.revisedAt) instruction = '已要求调整，等待负责人修订计划后重新评审。';
	else if (!pending?.digest) instruction = '请先澄清问题，再更新规格和计划。';
	else if (dispatched) instruction = '请等待当前派发结束后再确认。';

	return {
		availableActions,
		pendingDecision: pending && {
			...pending,
			...(pending.digest && {
				digest: pending.decisionDigest,
				reasons: [...new Set([...pending.reasons, ...(pending.second?.reasons ?? [])])],
			}),
			instruction,
		},
	};
}

export function planDetails(plan: ExecutionPlan, commits: ProgressState['commits'] = []) {
	const steps = plan.steps ?? [];
	const recorded = new Map(commits.map((c) => [c.step, c.sha]));
	return {
		summary: plan.summary,
		spec: renderSpec(plan.spec && { ...plan.spec, deviations: undefined }, 'zh-CN'),
		risks: plan.risks ?? [],
		steps: steps.map((step) => ({ ...step, sha: recorded.get(step.id) })),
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

export function latestDecision(p: ProgressState) {
	const approvals = p.human?.approvals;
	const last = approvals?.at(-1);
	const change = p.human?.changes?.at(-1);
	if (change && (!last || change.at > last.at))
		return { at: change.at, label: '要求调整', reason: change.reason, source: '工作台' };
	if (!last) return;
	const previous = approvals?.at(-2);
	const combined =
		last.value.stage === 'architecture' && previous?.value.stage === 'requirement' && previous.at === last.at;
	const scope = combined ? '需求范围及架构方案' : last.value.stage === 'architecture' ? '架构方案' : '需求范围';
	const actor = last.value.approvedBy;
	return {
		at: last.at,
		label: '已确认' + scope,
		reason: last.value.reason,
		source: actor.startsWith('dashboard:') ? '工作台' : actor.startsWith('host-chat:') ? '宿主对话' : '本地记录',
	};
}
export function taskScores(p: ProgressState) {
	const scores = [];
	if (p.lastUncertaintyScore !== undefined) scores.push('计划评审 · 不确定性评分 ' + p.lastUncertaintyScore);
	if (p.lastRiskScore !== undefined) scores.push('代码评审 · 风险评分 ' + p.lastRiskScore);

	return scores;
}
export function taskTimeline({ p, feedback, attempts }: Activity) {
	const timeline: Task['timeline'] = (p.statusHistory ?? []).map((h) => ({
		at: h.at,
		label: h.status === 'failed' ? '检查失败 · failed' : h.status,
	}));
	for (const { at, value } of p.human?.approvals ?? []) timeline.push({ at, label: '人工确认 · ' + value.stage });
	for (const change of p.human?.changes ?? []) {
		timeline.push({ at: change.at, label: '要求调整 · ' + change.stage });
		if (change.revisedAt) timeline.push({ at: change.revisedAt, label: '已修订方案 · ' + change.stage });
	}
	for (const attempt of attempts) {
		const { dispatchedAt, stoppedAt, acceptedAt, role, verdict } = attempt;
		if (dispatchedAt) timeline.push({ at: dispatchedAt, label: '已派发 · ' + role });
		if (stoppedAt) timeline.push({ at: stoppedAt, label: '已停止 · ' + role });
		if (acceptedAt) timeline.push({ at: acceptedAt, label: '收到结果 · ' + role + ' · ' + verdict });
	}
	for (const item of feedback) {
		timeline.push({ at: item.at, label: '验收反馈 · ' + item.acceptanceId });
		if (item.fix)
			timeline.push({
				at: item.fix.at,
				label: '追加 Fix · ' + item.acceptanceId + ' · ' + (item.fix.fixId ?? 'Step ' + item.fix.stepId),
			});
	}

	return timeline.sort((a, b) => b.at.localeCompare(a.at));
}
