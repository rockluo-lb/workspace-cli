import type { RoleResult } from '../contracts/role-result-schema.js';
import { hash } from '../portable/artifacts.js';
import type { PRBuildInput, PRBuilder, WorkflowOrchestratorDeps } from '../shared/types.js';
import { markDraft } from '../state/pr-draft.js';
import { renderPrMarkdown } from './pr-template.js';

export class MarkdownPrBuilder implements PRBuilder {
	async build(input: PRBuildInput): Promise<string> {
		return renderPrMarkdown(input);
	}
}

export async function buildDraft(
	{ prBuilder, config }: Pick<WorkflowOrchestratorDeps, 'prBuilder' | 'config'>,
	{ issue, plan, progress, prContext }: Pick<PRBuildInput, 'issue' | 'plan' | 'progress' | 'prContext'>,
	result?: RoleResult
) {
	const verified = result?.role === 'verify' ? result : undefined;
	const body = await prBuilder.build({
		issue,
		links: issue.links,
		plan,
		progress,
		prContext,
		aiDisclosure: config.pr.aiDisclosure,
		acceptance: verified?.acceptance,
		verifyResults: verified?.commands,
	});
	const version = verified
		? [verified.runId, verified.attemptId, verified.headSha, verified.commands.map((c) => c.command)]
		: progress.commits;
	return markDraft(body, hash(JSON.stringify(version)));
}
