import type { CodeReview, CommandResult, PlanReview, PlanStep } from '../shared/types.js';

export function renderStepReport(step: PlanStep, sections: string[], verifyResults?: CommandResult[]): string {
	const verify =
		verifyResults && verifyResults.length > 0
			? verifyResults
					.map((result) => `- \`${result.command}\`: ${result.code === 0 ? 'pass' : `fail (${result.code})`}`)
					.join('\n')
			: '- Not run';

	return `# Step ${step.id} Report

## Step
- Title: ${step.title}
- Status: ${step.status}
- Commit: \`${step.commitMessage}\`

## Notes
${sections.map((item) => `- ${item}`).join('\n')}

## Verification
${verify}
`;
}

export function renderVerifyReport(results: CommandResult[]): string {
	return `# Task Verification

${results.map((result) => `- \`${result.command}\`: ${result.code === 0 ? 'pass' : `fail (${result.code})`}`).join('\n')}
`;
}

const CATEGORY_LABELS: Record<string, string> = {
	divergence: '差异化 / 不确定',
	scope: '范围',
	design: '设计假设',
	verification: '验证',
	context: '上下文',
};

export function renderReviewReport(review: PlanReview): string {
	const leadDefaults = review.openQuestions.filter((question) => question.leadDefault !== undefined);
	const leadDefaultSection =
		leadDefaults.length > 0
			? `\n## Lead Defaults (confirm with the user)\n\n这些问题由 lead 给出了默认答案，尚未经用户确认，仍按一半权重计入不确定度。用户确认后把对应 decision 的 \`source\` 改为 \`user\`。\n\n${leadDefaults
					.map((question) => `- ${question.prompt}\n  - Lead default: ${question.leadDefault}`)
					.join('\n')}\n`
			: '';
	const questions =
		review.openQuestions.length > 0
			? review.openQuestions
					.filter((question) => question.leadDefault === undefined)
					.map((question) => {
						const label = CATEGORY_LABELS[question.category] ?? question.category;
						const step = question.relatedStepId ? ` (Step ${question.relatedStepId})` : '';
						return `- [${label}]${step} ${question.prompt}`;
					})
					.join('\n')
			: '- 无未决问题';

	return `# Plan Review for ${review.jiraKey}

## Verdict
- Iteration: ${review.iteration}
- Uncertainty score: ${review.uncertaintyScore} (threshold ${review.threshold})
- Approved: ${review.approved ? 'yes' : 'no'}
- Human decision needed: ${review.needsDecision ? 'yes' : 'no'}

## Open Questions
${questions || '- 无未决问题'}
${leadDefaultSection}
## Signals
${review.signals.map((signal) => `- ${signal}`).join('\n') || '- None'}

## Next
${
	review.needsDecision
		? '- 等待人工决策。运行 `vibe decision <JIRA_KEY>` 查看待确认事项。'
		: review.approved
			? '- 计划检查通过。运行 `vibe resume <JIRA_KEY>` 查看下一步，Strict 模式仍需独立审核。'
			: '- 请携带上述未决问题询问用户，补充信息后重新运行 `vibe plan` 完善计划，再次 `vibe review`。'
}
`;
}

const FINDING_LABELS: Record<string, string> = {
	'over-engineering': '过度设计',
	'convention': '项目规范',
	'complexity': '复杂度',
	'dependency': '依赖',
	'scope': '范围',
};

export function renderCodeReviewReport(review: CodeReview): string {
	const findings =
		review.findings.length > 0
			? review.findings
					.map((finding) => {
						const label = FINDING_LABELS[finding.category] ?? finding.category;
						const file = finding.file ? ` \`${finding.file}\`` : '';
						return `- [${label}]${file} ${finding.message}`;
					})
					.join('\n')
			: '- 无问题';

	return `# Code Review for ${review.jiraKey} Step ${review.stepId}

## Verdict
- Iteration: ${review.iteration}
- Risk score: ${review.riskScore} (threshold ${review.threshold})
- Passed: ${review.passed ? 'yes' : 'no'}

## Findings
${findings}

## Signals
${review.signals.map((signal) => `- ${signal}`).join('\n') || '- None'}

## Next
${
	review.passed
		? '- 风险足够低，可以提交该步骤 (`vibe commit <JIRA_KEY> --step N`)。'
		: review.retryExhausted
			? '- 已达到重试上限，风险仍超标。停止自动重试，处理剩余风险并重新执行步骤检查后再评审。'
			: '- 请先按上述发现精简/修正代码（优先消除过度设计），再重新运行 `vibe code-review <JIRA_KEY> --step N`。'
}
`;
}
