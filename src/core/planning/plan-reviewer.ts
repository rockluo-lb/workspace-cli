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
			const decision =
				decisions.get(question.prompt) ?? (source !== undefined ? decisions.get(source.trim()) : undefined);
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
					prompt: `How should the plan mitigate “${risk}”? Does it need additional context or changed steps?`,
					weight: hasDivergenceWording(risk) ? 0.18 : 0.12,
				},
				risk
			);
		}

		for (const assumption of plan.assumptions) {
			if (!hasUncertainWording(assumption) && !hasDivergenceWording(assumption)) {
				if (decisions.get(assumption.trim())?.source === 'user') decidedCount++;
				continue;
			}
			addQuestion(
				{
					category: 'design',
					prompt: `Is the assumption “${assumption}” valid? If not, how should the plan change?`,
					weight: 0.15,
				},
				assumption
			);
		}

		for (const step of plan.steps) {
			if (step.expectedFiles.length === 0) {
				addQuestion({
					category: 'scope',
					prompt: `Specify the expected files for step ${step.id} “${step.title}”.`,
					relatedStepId: step.id,
					weight: 0.15,
				});
			}
			if (hasUncertainWording(step.description) || hasUncertainWording(step.title)) {
				addQuestion({
					category: 'scope',
					prompt: `Clarify the implementation details for step ${step.id} “${step.title}”.`,
					relatedStepId: step.id,
					weight: 0.12,
				});
			}
			if (hasDivergenceWording(step.description)) {
				addQuestion({
					category: 'divergence',
					prompt: `Resolve the conflicting requirements for step ${step.id} “${step.title}” in each target environment.`,
					relatedStepId: step.id,
					weight: 0.15,
				});
			}
			if (step.verifyCommands.length === 0) {
				addQuestion({
					category: 'verification',
					prompt: `Supply verification commands for step ${step.id} “${step.title}”.`,
					relatedStepId: step.id,
					weight: 0.1,
				});
			}
		}

		if (repoContext.partial) {
			addQuestion({
				category: 'context',
				prompt: `Repository analysis is incomplete. Verify the technology stack and directory structure before planning.`,
				weight: 0.2,
			});
			signals.push('repoContext.partial=true');
		}

		const migration = isMigrationText(issuePlainText(issue));
		const writtenPlan = planText(plan);
		if (migration && !input.target?.sourceRoot && !/目标仓库|target repository|唯一写入/i.test(writtenPlan)) {
			addQuestion({
				category: 'divergence',
				prompt: `For this migration, confirm that ${input.target?.rootDir ?? repoContext.repoName} is the only writable target. Specify the read-only reference repository with --source.`,
				weight: 0.25,
			});
		}
		if (migration && !/parity|对照|迁移清单|逐项/i.test(writtenPlan)) {
			addQuestion({
				category: 'verification',
				prompt: `Add an itemized parity checklist covering old and new entry points, differences and verification evidence. Keep unverified integrations open.`,
				weight: 0.25,
			});
		}

		const figmaLinks = links.filter((link) => link.type === 'figma');
		if (figmaLinks.length > 0 && figmaLinks.every((link) => !link.metadata?.nodeId)) {
			addQuestion({
				category: 'context',
				prompt: `The Figma link has no node. Locate the specific frame before implementation. A file link alone cannot establish visual details.`,
				weight: 0.22,
			});
		}
		if (figmaLinks.length === 0 && /ui|界面|页面|design|figma|视觉|样式/i.test(issue.summary)) {
			addQuestion({
				category: 'context',
				prompt: `This issue involves UI changes but lacks Figma context. Obtain the design link or confirm visual requirements.`,
				weight: 0.18,
			});
		}

		if (issue.acceptanceCriteria.length === 0) {
			addQuestion({
				category: 'divergence',
				prompt: `Clarify the missing acceptance criteria with the user.`,
				weight: 0.15,
			});
			signals.push('acceptanceCriteria=empty');
		}

		const uncertaintyScore = Number(Math.min(score, 1).toFixed(2));
		const threshold = config.review.uncertaintyThreshold;
		const reachedMaxIterations = iteration >= config.review.maxIterations;
		const approved = input.diagnosticOnly || uncertaintyScore <= threshold;
		const needsDecision = reachedMaxIterations && !approved;
		if (input.diagnosticOnly) signals.push('本地评分仅作提示，编码前仍需独立计划评审通过。');

		if (needsDecision) {
			signals.push(`reached max review iterations (${config.review.maxIterations}); human decision required`);
		}

		signals.push(
			`score=${uncertaintyScore} threshold=${threshold} questions=${openQuestions.length} decided=${decidedCount} leadDefaults=${leadDefaultCount}`
		);

		return {
			jiraKey: input.jiraKey,
			uncertaintyScore,
			threshold,
			approved,
			needsDecision,
			openQuestions: openQuestions.sort((a, b) => b.weight - a.weight),
			signals,
			iteration,
		};
	}
}
