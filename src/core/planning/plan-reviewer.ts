import { isMigrationText, issuePlainText } from '../shared/migration.js';
import type { ExecutionPlan, OpenQuestion, PlanReview, PlanReviewInput, PlanReviewer } from '../shared/types.js';

const LEAD_DEFAULT_WEIGHT = 0.5;
const TBD_TOKENS = ['tbd', 'todo', '待定', '待确认', '不确定', 'unclear', 'unknown', '?', '待补充'];
const DIVERGENCE_TOKENS = ['差异', 'divergence', 'inconsistent', '冲突', 'conflict', '不一致', '歧义', 'ambiguous'];

function hasUncertainWording(text: string | undefined): boolean {
	if (!text) {
		return false;
	}
	const lower = text.toLowerCase();
	return TBD_TOKENS.some((token) => lower.includes(token));
}

function planText(plan: ExecutionPlan): string {
	return [
		plan.summary,
		...plan.assumptions,
		...plan.risks,
		...plan.steps.map((step) => `${step.title}\n${step.description}`),
	].join('\n');
}

function hasDivergenceWording(text: string | undefined): boolean {
	if (!text) {
		return false;
	}
	const lower = text.toLowerCase();
	return DIVERGENCE_TOKENS.some((token) => lower.includes(token));
}

export class HeuristicPlanReviewer implements PlanReviewer {
	review(input: PlanReviewInput): PlanReview {
		const { plan, repoContext, issue, links, config, iteration } = input;
		const openQuestions: OpenQuestion[] = [];
		const signals: string[] = [];
		let score = 0;
		const decisions = new Map((plan.decisions ?? []).map((decision) => [decision.question.trim(), decision]));
		let decidedCount = 0;
		let leadDefaultCount = 0;

		const addQuestion = (question: OpenQuestion, source?: string): void => {
			const decision = decisions.get(question.prompt) ?? (source !== undefined ? decisions.get(source.trim()) : undefined);
			if (decision?.source === 'user') {
				decidedCount += 1;
				return;
			}
			if (decision) {
				leadDefaultCount += 1;
				const weight = Number((question.weight * LEAD_DEFAULT_WEIGHT).toFixed(3));
				openQuestions.push({ ...question, weight, leadDefault: decision.answer });
				score += weight;
				return;
			}
			openQuestions.push(question);
			score += question.weight;
		};

		for (const risk of plan.risks) {
			addQuestion(
				{
					category: 'divergence',
					prompt: `如何应对已识别的风险：「${risk}」？是否需要调整对应步骤或补充上下文？`,
					weight: hasDivergenceWording(risk) ? 0.18 : 0.12,
				},
				risk
			);
		}

		for (const assumption of plan.assumptions) {
			const weight = hasUncertainWording(assumption) ? 0.15 : 0.08;
			addQuestion(
				{
					category: 'design',
					prompt: `请确认假设是否成立：「${assumption}」。若不成立，计划需要如何修改？`,
					weight,
				},
				assumption
			);
		}

		for (const step of plan.steps) {
			if (step.expectedFiles.length === 0) {
				addQuestion({
					category: 'scope',
					prompt: `步骤 ${step.id}「${step.title}」尚未确定要改动的文件，请补充预期文件范围。`,
					relatedStepId: step.id,
					weight: 0.15,
				});
			}
			if (hasUncertainWording(step.description) || hasUncertainWording(step.title)) {
				addQuestion({
					category: 'scope',
					prompt: `步骤 ${step.id}「${step.title}」描述中存在待确认信息，请明确具体实现方式。`,
					relatedStepId: step.id,
					weight: 0.12,
				});
			}
			if (hasDivergenceWording(step.description)) {
				addQuestion({
					category: 'divergence',
					prompt: `步骤 ${step.id}「${step.title}」涉及差异化/冲突点，请确认在各目标环境下的处理方式。`,
					relatedStepId: step.id,
					weight: 0.15,
				});
			}
			if (step.verifyCommands.length === 0) {
				addQuestion({
					category: 'verification',
					prompt: `步骤 ${step.id}「${step.title}」缺少验证命令，请补充如何验证该步骤。`,
					relatedStepId: step.id,
					weight: 0.1,
				});
			}
		}

		if (repoContext.partial) {
			addQuestion({
				category: 'context',
				prompt: '仓库上下文分析不完整，请确认技术栈、目录结构等关键信息，避免计划基于错误假设。',
				weight: 0.2,
			});
			signals.push('repoContext.partial=true');
		}

		const migration = isMigrationText(issuePlainText(issue));
		const writtenPlan = planText(plan);
		if (migration && !input.target?.sourceRoot && !/目标仓库|target repository|唯一写入/i.test(writtenPlan)) {
			addQuestion({
				category: 'divergence',
				prompt: `该工单像是跨仓库迁移。当前写入仓库是 ${input.target?.rootDir ?? repoContext.repoName}。请确认它是唯一改动目标，并用 --source 标出只读旧仓库。`,
				weight: 0.25,
			});
		}
		if (migration && !/parity|对照|迁移清单|逐项/i.test(writtenPlan)) {
			addQuestion({
				category: 'verification',
				prompt: '迁移计划还没有逐项对照清单。请补充旧入口、新入口、差异类型和验证证据，未联调项保持未完成。',
				weight: 0.25,
			});
		}

		const figmaLinks = links.filter((link) => link.type === 'figma');
		if (figmaLinks.length > 0 && figmaLinks.every((link) => !link.metadata?.nodeId)) {
			addQuestion({
				category: 'context',
				prompt: 'Figma 链接没有节点。请先定位到具体画板再实现；整文件上下文只够做目录，不够还原界面。',
				weight: 0.22,
			});
		}
		if (figmaLinks.length === 0 && /ui|界面|页面|design|figma|视觉|样式/i.test(issue.summary)) {
			addQuestion({
				category: 'context',
				prompt: 'Jira issue 涉及 UI/视觉改动，但未解析到 Figma 设计上下文，请补充设计链接或确认视觉规范。',
				weight: 0.18,
			});
		}

		if (issue.acceptanceCriteria.length === 0) {
			addQuestion({
				category: 'divergence',
				prompt: 'Jira issue 缺少明确的验收标准，请与用户确认完成的判定条件。',
				weight: 0.15,
			});
			signals.push('acceptanceCriteria=empty');
		}

		const uncertaintyScore = Number(Math.min(score, 1).toFixed(2));
		const threshold = config.review.uncertaintyThreshold;
		const reachedMaxIterations = iteration >= config.review.maxIterations;
		const forcedApproval = reachedMaxIterations && uncertaintyScore > threshold;
		const approved = uncertaintyScore <= threshold || forcedApproval;

		if (forcedApproval) {
			signals.push(`reached max review iterations (${config.review.maxIterations}); forcing approval`);
		}

		signals.push(
			`score=${uncertaintyScore} threshold=${threshold} questions=${openQuestions.length} decided=${decidedCount} leadDefaults=${leadDefaultCount}`
		);

		return {
			jiraKey: input.jiraKey,
			uncertaintyScore,
			threshold,
			approved,
			forcedApproval,
			openQuestions: openQuestions.sort((a, b) => b.weight - a.weight),
			signals,
			iteration,
		};
	}
}
