import { renderPlanTrace } from '../planning/plan-trace.js';
import { acceptanceMapping, renderAcceptanceOutcomes } from '../portable/acceptance.js';
import type { PRBuildInput } from '../shared/types.js';
import { humanReviewItems } from './human-review.js';

export function renderPrMarkdown(input: PRBuildInput): string {
	const links =
		input.links.length > 0
			? input.links.map((link) => `- [${link.title ?? link.type}](${link.url})`).join('\n')
			: '- None';
	const steps = input.plan.steps.map((step) => `- Step ${step.id}: ${step.title} (\`${step.status}\`)`).join('\n');
	const commits =
		input.progress.commits.length > 0
			? input.progress.commits
					.flatMap((commit, i) => [
						`- Step ${commit.step}: \`${commit.sha}\` ${commit.message}`,
						...(input.progress.fixes ?? [])
							.filter((f) => f.sha && f.afterSteps === i + 1)
							.map((f) => `- ${f.id}: \`${f.sha}\` ${f.commitMessage}`),
					])
					.join('\n')
			: '- None';
	const checks = input.verifyResults ?? [];
	// PR drafts may leave the workspace. Keep command arguments and output local.
	const verify = checks.length
		? `- 任务检查通过 ${checks.filter(({ code }) => code === 0).length}/${checks.length} 项`
		: '- Not run';

	const criteria = acceptanceMapping(input.plan);
	const acceptance =
		criteria?.length && input.acceptance
			? `\n## Acceptance verification\n\n${renderAcceptanceOutcomes(criteria, input.acceptance)}\n`
			: '';
	const trace = renderPlanTrace(input.plan);
	return `# ${input.issue.summary}

Jira: \`${input.issue.key}\`

## Summary
${input.plan.summary}

## Links
${links}

## Steps
${steps}

## Commits
${commits}

## Verification
${verify}
${acceptance}
${trace ? `${trace}\n\n` : ''}## PR Context
- Repository: ${input.prContext?.repositoryFullName ?? 'unknown'}
- Branch: ${input.prContext?.branchName ?? input.plan.branch}
- Compare: ${input.prContext?.compareUrl ?? 'n/a'}

## Human code review (optional)
${humanReviewItems(input)
	.map((item) => '- ' + item)
	.join('\n')}

If an issue is found, run \`vibe fix ${input.issue.key} --message "<issue>" --file <path>\` with the applicable acceptance IDs, then repeat review and verification.

## AI Disclosure
${input.aiDisclosure}
`;
}
