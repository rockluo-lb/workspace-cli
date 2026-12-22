import { devLabel, devOwner } from '../../contracts/dev.js';
import { renderSpec } from '../contracts/task-spec.js';
import { renderPlanTrace } from '../planning/plan-trace.js';
import { acceptanceMapping, renderAcceptanceMapping } from '../portable/acceptance.js';
import type { ExecutionPlan } from '../shared/types.js';

export function renderPlanMarkdown(plan: ExecutionPlan): string {
	const steps = plan.steps
		.map((step) => {
			const files =
				step.expectedFiles.length > 0
					? step.expectedFiles.map((file) => `- \`${file}\``).join('\n')
					: '- _TBD_';
			const verify = step.verifyCommands.map((command) => `- \`${command}\``).join('\n');
			return `## Step ${step.id}: ${step.title}

${step.description}

负责人 · ${devLabel(devOwner(step))}

Status: \`${step.status}\`

Expected files:
${files}

Verify:
${verify}

Commit:
\`${step.commitMessage}\``;
		})
		.join('\n\n');

	const criteria = acceptanceMapping(plan);
	const acceptance = criteria?.length ? `\n## Acceptance criteria\n\n${renderAcceptanceMapping(criteria)}\n` : '';
	const trace = renderPlanTrace(plan, true);
	return `# Execution Plan for ${plan.jiraKey}

Branch: \`${plan.branch}\`

## Summary
${plan.summary}

${renderSpec(plan.spec)}
## Assumptions
${plan.assumptions.map((item) => `- ${item}`).join('\n') || '- None'}

## Risks
${plan.risks.map((item) => `- ${item}`).join('\n') || '- None'}

## Decisions
${(plan.decisions ?? []).map((item) => `- ${item.question}\n  - ${item.answer} (${item.source === 'user' ? 'user' : 'lead default'})`).join('\n') || '- None'}
${acceptance}
${trace ? `${trace}\n\n` : ''}${steps}
`;
}
