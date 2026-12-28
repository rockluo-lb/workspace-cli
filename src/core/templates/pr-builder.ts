import type { RoleResult } from '../contracts/role-result-schema.js';
import type { PRBuildInput, PRBuilder, WorkflowOrchestratorDeps } from '../shared/types.js';
import { renderPrMarkdown } from './pr-template.js';

export class MarkdownPrBuilder implements PRBuilder {
	async build(input: PRBuildInput): Promise<string> {
		return renderPrMarkdown(input);
	}
}

export function buildDraft(
	{ prBuilder, config }: Pick<WorkflowOrchestratorDeps, 'prBuilder' | 'config'>,
	{ issue, plan, progress, prContext }: Pick<PRBuildInput, 'issue' | 'plan' | 'progress' | 'prContext'>,
	result?: RoleResult
) {
	const verified = result?.role === 'verify' ? result : undefined;
	return prBuilder.build({
		issue,
		links: issue.links,
		plan,
		progress,
		prContext,
		aiDisclosure: config.pr.aiDisclosure,
		acceptance: verified?.acceptance,
		verifyResults: verified?.commands,
	});
}
