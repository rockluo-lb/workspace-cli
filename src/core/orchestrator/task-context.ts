import fs from 'fs-extra';
import path from 'node:path';
import { memoryNotice, selectMemory } from '../memory/brief-memory.js';
import { syncProjectGuidance } from '../memory/project-guidance.js';
import { identifyCriteria } from '../portable/acceptance.js';
import { hash } from '../portable/artifacts.js';
import { issueImportSchema, materialSchema, readIssueImport } from '../portable/issue-import.js';
import { guidanceIndex, loadProjectRules } from '../repo/project-rules.js';
import { describeProfile } from '../routing/profile.js';
import { AppError } from '../shared/errors.js';
import type { ContextOptions, ContextResult, ExternalLink } from '../shared/types.js';
import { renderContextMarkdown } from '../templates/context-template.js';
import type { WorkflowServices } from './workflow-services.js';
import { requireIssue, requireProgress, updateTaskStatus } from './workflow-state.js';

export async function buildContext(
	services: WorkflowServices,
	jiraKey: string,
	options?: ContextOptions
): Promise<ContextResult> {
	let progress = await requireProgress(services, jiraKey);
	if (progress.awaitingBase)
		throw new AppError(
			'BASE_NOT_FOUND',
			'Confirm the base before context: vibe base ' + jiraKey + ' --base <branch>'
		);
	if (options?.materialsFile) {
		await addMaterials(services, jiraKey, options.materialsFile);
		progress = await requireProgress(services, jiraKey);
	}
	const issue = await requireIssue(services, jiraKey);
	const links = (await services.deps.taskStore.loadLinks(jiraKey)) ?? [];
	if (progress.portable) await services.portable.ensureIdle(jiraKey);
	const confluencePages = [];
	const figmaContexts = [];
	const warnings: string[] = [];
	let projectGuidance: string | undefined;
	if (progress.portable) {
		const rules = await loadProjectRules(services.deps.rootDir, []);
		const warning = await syncProjectGuidance(services.deps.rootDir, rules);
		if (warning) warnings.push(warning);
		projectGuidance = guidanceIndex(rules);
	}

	for (const link of progress.portable ? [] : links) {
		if (link.type === 'confluence') {
			const page = await services.deps.tools.jira.resolveConfluence(link.url);
			if (page) {
				confluencePages.push(page);
			}
		}
		if (link.type === 'figma') {
			try {
				const ref = await services.deps.tools.figma.parseUrl(link.url);
				const context = await services.deps.tools.figma.resolveContext(ref);
				figmaContexts.push(context);
				if (context.partial) {
					warnings.push(`Figma context is partial for ${link.url}`);
				}
			} catch (error) {
				warnings.push(
					`Unable to resolve Figma context: ${link.url} (${error instanceof Error ? error.message : String(error)})`
				);
			}
		}
	}

	const githubContext =
		!progress.portable && services.deps.config.github.repository
			? await services.deps.tools.github.getRepositoryMeta(services.deps.config.github.repository)
			: undefined;
	const repoContext = await services.deps.repoAnalyzer.analyze({
		localRepoPath: services.deps.rootDir,
		repositoryFullName: services.deps.config.github.repository,
		githubContext,
	});

	await services.deps.taskStore.saveRepoContext(jiraKey, repoContext);
	const acceptanceCriteria = progress.portable ? identifyCriteria(issue.acceptanceCriteria) : undefined;
	let content = renderContextMarkdown({
		issue,
		acceptanceCriteria,
		repoContext,
		figmaContexts,
		confluencePages,
	});
	if (progress.portable) {
		const imported = await readIssueImport(
			path.join(services.deps.stateRoot, 'tasks', jiraKey, 'issue-import.json'),
			jiraKey
		);
		const missing = links.filter(
			(link) =>
				['figma', 'confluence'].includes(link.type) &&
				!imported.materials.some((material) => material.reference === link.url)
		);
		if (missing.length)
			throw new AppError(
				'CAPABILITY_UNAVAILABLE',
				`Import retrieved material for: ${missing.map((link) => link.url).join(', ')}`
			);
		content += `\n## Retrieved issue\n${imported.issue.description ?? ''}\n`;
		content += imported.materials.map((material) => `\n## ${material.reference}\n${material.content}\n`).join('');
	}
	if (projectGuidance) content += '\n## Project guidance\n' + projectGuidance + '\n';
	if (progress.classification) content += '\n## Delivery profile\n' + describeProfile(progress.classification) + '\n';
	const reportPath = await services.deps.taskStore.writeReport(jiraKey, 'context.md', content);
	// A context refresh must not replace a retryable portable failure with a request to regenerate its plan.
	const retryingPlan =
		progress.status === 'failed' && progress.portable && (await services.deps.taskStore.loadPlan(jiraKey));
	const nextProgress =
		progress.status === 'initialized' || (progress.status === 'failed' && !retryingPlan)
			? updateTaskStatus(progress, 'context_ready')
			: progress;
	await services.deps.taskStore.saveProgress(jiraKey, nextProgress);
	await services.deps.taskStore.appendLog(jiraKey, 'context.log', `Built context for ${jiraKey}`);

	const { selection } = await selectMemory(services.deps.rootDir, issue, progress, { role: 'lead' });
	return {
		...(projectGuidance && { projectGuidance }),
		...(selection && { leadMemory: { notice: memoryNotice, ...selection } }),
		jiraKey,
		reportPath,
		repoContext,
		warnings,
		...(acceptanceCriteria && { acceptanceCriteria }),
	};
}

/** Adds material retrieved after start (for example a design delivered mid-task) to a portable task. */
async function addMaterials(services: WorkflowServices, jiraKey: string, file: string): Promise<void> {
	const progress = await requireProgress(services, jiraKey);
	if (!progress.portable)
		throw new AppError(
			'CAPABILITY_UNAVAILABLE',
			'Materials can only be added to portable tasks started with --issue'
		);
	await services.portable.ensureIdle(jiraKey);
	const importPath = path.join(services.deps.stateRoot, 'tasks', jiraKey, 'issue-import.json');
	const imported = await readIssueImport(importPath, jiraKey);
	const raw: unknown = await fs.readJson(file);
	const added = materialSchema
		.array()
		.min(1)
		.parse(Array.isArray(raw) ? raw : [raw]);
	const byReference = new Map(imported.materials.map((material) => [material.reference, material]));
	for (const material of added) byReference.set(material.reference, material);
	imported.materials = [...byReference.values()];
	const links = (await services.deps.taskStore.loadLinks(jiraKey)) ?? [];
	const issue = await services.deps.taskStore.loadIssue(jiraKey);
	for (const { reference } of added) {
		if (!/^https?:\/\//.test(reference) || links.some((link) => link.url === reference)) continue;
		const link = { type: linkTypeFor(reference), url: reference, source: 'manual' as const };
		links.push(link);
		imported.issue.links.push(link);
		issue?.links.push(link);
	}
	await fs.writeFile(importPath, JSON.stringify(issueImportSchema.parse(imported), null, 2));
	await services.deps.taskStore.saveProgress(jiraKey, {
		...progress,
		requirementsHash: hash(JSON.stringify(imported)),
	});
	await services.deps.taskStore.saveLinks(jiraKey, links);
	if (issue) await services.deps.taskStore.saveIssue(jiraKey, issue);
	await services.deps.taskStore.appendLog(
		jiraKey,
		'context.log',
		`Added material: ${added.map((material) => material.reference).join(', ')}`
	);
}

function linkTypeFor(url: string): ExternalLink['type'] {
	if (url.includes('figma.com')) return 'figma';
	if (url.includes('confluence') || url.includes('/wiki/')) return 'confluence';
	return 'other';
}
