import fs from 'fs-extra';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { briefSchema, CONTRACT_VERSION, type ContextSource, type RoleBrief } from '../contracts/brief-schema.js';
import { approvedForBrief, latestHandoffByStep, loadLessons } from '../memory/lessons.js';
import { loadProjectRules } from '../repo/project-rules.js';
import { resolveStateBaseDir, workspaceId } from '../shared/state-paths.js';
import type { BriefOptions, ExecutionPlan, JiraIssueContext, ProgressState } from '../shared/types.js';
import { hash, type Snapshot } from './artifacts.js';

export async function portableContractText() {
	const here = path.dirname(fileURLToPath(import.meta.url));
	for (const relative of ['../../../roles.contract.md', '../../../../roles.contract.md']) {
		const file = path.resolve(here, relative);
		if (await fs.pathExists(file)) return fs.readFile(file, 'utf8');
	}
	throw new Error('roles.contract.md is missing from this installation');
}

export async function assembleBrief(input: {
	root: string;
	taskDir: string;
	attemptDir: string;
	attemptId: string;
	progress: ProgressState;
	plan: ExecutionPlan;
	issue: JiraIssueContext;
	options: BriefOptions;
	snapshot: Snapshot;
	commands: string[];
	reviewBaseSha?: string;
}): Promise<RoleBrief> {
	const { root, taskDir, attemptDir, progress, plan, issue, options } = input;
	const portable = progress.portable!;
	const sources: ContextSource[] = [];
	async function source(kind: ContextSource['kind'], reference: string, content: string) {
		const id = `source-${sources.length + 1}`;
		const snapshotPath = path.join(attemptDir, `${id}.txt`);
		await fs.writeFile(snapshotPath, content, { flag: 'wx' });
		sources.push({ id, kind, reference, snapshotPath, contentHash: hash(content) });
		return id;
	}
	await source('rule', 'roles.contract.md', await portableContractText());
	await source('issue', issue.key, await fs.readFile(path.join(taskDir, 'issue-import.json'), 'utf8'));
	const context = await fs.readFile(path.join(taskDir, 'reports/context.md'), 'utf8');
	await source('issue', `${issue.key} context`, context);
	const contextPath = sources[sources.length - 1]!.snapshotPath;
	const selectedStep = plan.steps.find((step) => step.id === options.stepId);
	const files =
		options.role === 'coding'
			? (selectedStep?.expectedFiles ?? [])
			: plan.steps.flatMap((step) => step.expectedFiles);
	const projectRules = await loadProjectRules(root, files);
	const rules = [];
	if (projectRules.agentsMd)
		rules.push({
			sourceId: await source('rule', 'AGENTS.md', projectRules.agentsMd),
			content: projectRules.agentsMd,
			required: true,
		});
	for (const rule of [...projectRules.applied, ...projectRules.onDemand]) {
		rules.push({
			sourceId: await source('rule', rule.file, rule.content),
			content: rule.content,
			required: projectRules.applied.includes(rule),
		});
	}
	const lessons = [];
	for (const lesson of approvedForBrief(await loadLessons(resolveStateBaseDir()), workspaceId(root))) {
		lessons.push({
			id: lesson.id,
			sourceId: await source('lesson', lesson.id, JSON.stringify(lesson)),
			text: lesson.text,
			scope: lesson.scope,
		});
	}
	const decisions = [];
	for (const decision of plan.decisions ?? []) {
		decisions.push({
			...decision,
			source: decision.source ?? ('lead' as const),
			sourceId: await source('decision', `${issue.key} plan.decisions`, JSON.stringify(decision)),
		});
	}
	const handoff = [];
	const log = path.join(taskDir, 'logs/handoff.md');
	for (const entry of latestHandoffByStep((await fs.pathExists(log)) ? await fs.readFile(log, 'utf8') : '')) {
		handoff.push({
			from: 'coding' as const,
			sourceId: await source('handoff', `${issue.key} step ${entry.stepId}`, entry.text),
			summary: entry.text,
		});
	}
	const base = {
		contractVersion: CONTRACT_VERSION,
		briefVersion: CONTRACT_VERSION,
		runId: portable.runId,
		attemptId: input.attemptId,
		jiraKey: issue.key,
		summary: issue.summary,
		acceptanceCriteria: issue.acceptanceCriteria,
		contextPath,
		reportPath: path.join(attemptDir, 'report.md'),
		repository: { root, baseSha: portable.baseSha, headSha: input.snapshot.headSha },
		diffRange: `${options.role === 'branch-review' ? (input.reviewBaseSha ?? portable.baseSha) : portable.baseSha}..${input.snapshot.headSha}`,
		rules,
		lessons,
		decisions,
		notes: options.notes ?? [],
		handoff,
		contextSources: sources,
	};
	const steps = plan.steps.map(({ status: _status, rationale: _rationale, origin: _origin, ...step }) => step);
	const extra =
		options.role === 'coding'
			? { step: steps.find((step) => step.id === options.stepId) }
			: options.role === 'verify'
				? { step: null, commands: input.commands }
				: options.role === 'branch-review'
					? { step: null, steps, reviewBaseSha: input.reviewBaseSha ?? portable.baseSha }
					: { step: null, steps };
	return briefSchema.parse({ ...base, role: options.role, ...extra });
}

export function renderPortableBrief(brief: RoleBrief): string {
	return `# ${brief.role}: ${brief.jiraKey}\n\n${brief.summary}\n\nRead the role contract snapshot in contextSources first. Use only this brief and its referenced materials. Return open questions to lead. Write the report to ${brief.reportPath}; return role-result JSON separately.\n\n## Acceptance criteria\n${brief.acceptanceCriteria.map((item) => `- ${item}`).join('\n')}\n\n## Canonical input\n\nThe following is the same validated data as brief.json.\n\n\`\`\`json\n${JSON.stringify(brief, null, 2)}\n\`\`\`\n`;
}
