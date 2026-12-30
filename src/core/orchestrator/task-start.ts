import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { requirementRisks } from '../approval/decision.js';
import { resolveDefinitions } from '../definitions/resolver.js';
import { snapshotDefinitions } from '../definitions/snapshot.js';
import { resolveBaseRef } from '../git/base-ref.js';
import { assertGroupId } from '../group/task-group.js';
import { ensureProjectMemory } from '../memory/palace.js';
import { syncProjectGuidance } from '../memory/project-guidance.js';
import { readIssueImport } from '../portable/issue-import.js';
import { loadProjectRules } from '../repo/project-rules.js';
import { classify } from '../routing/profile.js';
import { AppError } from '../shared/errors.js';
import { slimIssue } from '../shared/issue-text.js';
import { isMigrationText, issuePlainText, parityChecklistTemplate } from '../shared/migration.js';
import type {
	ExternalLink,
	JiraIssueContext,
	ProgressState,
	StartTaskOptions,
	StartTaskResult,
} from '../shared/types.js';
import { assertValidJiraKey, renderBranchName } from '../shared/validation.js';
import { groupMember } from './group-workflow.js';
import type { WorkflowServices } from './workflow-services.js';

export async function startTask(
	services: WorkflowServices,
	jiraKey: string,
	options?: StartTaskOptions
): Promise<StartTaskResult> {
	const start = await prepareStart(services, jiraKey, options);
	const { currentBranch, definitions } = await services.deps.taskStore.startRun(jiraKey, () =>
		initializeRun(services, jiraKey, start, options)
	);
	const { imported, warnings, awaitingBase, initialBranch, baseBranch, resolvedBase, branch, classification } = start;
	if (imported) await syncStartMemory(services.deps.rootDir, warnings);
	const confirmation = [
		`Target repository: ${services.deps.rootDir}`,
		`Base branch: ${baseBranch}${resolvedBase?.remoteBranch ? ` (PR target: ${resolvedBase.remoteBranch})` : ''}`,
		`Feature branch: ${branch}`,
		...(options?.group ? [`Group: ${options.group}`] : []),
		options?.sourceRoot
			? `Source repository (read-only): ${options.sourceRoot}`
			: 'Source repository: none (current repo is the write target)',
	].join('\n');
	const planningSkills = definitions?.skills.flatMap(({ id, roles, snapshotPath }) =>
		id && id !== 'vibe' && roles.includes('lead') ? [{ id, snapshotPath }] : []
	);

	return {
		awaitingBase,
		jiraKey,
		classification,
		initialBranch,
		baseBranch,
		branch,
		currentBranch,
		taskDir: path.join(services.deps.stateRoot, 'tasks', jiraKey),
		warnings,
		targetRoot: services.deps.rootDir,
		sourceRoot: options?.sourceRoot,
		confirmation,
		...(options?.group && { group: options.group }),
		...(planningSkills?.length && { planningSkills }),
	};
}

async function resolveStartBase(services: WorkflowServices, options?: StartTaskOptions) {
	const awaitingBase = !!options?.issueFile && !options.base;
	if (!awaitingBase) await services.deps.gitService.ensureCleanWorktree();
	const initialBranch = await services.deps.gitService.getCurrentBranch();
	const fallbackBaseBranch = services.deps.config.baseBranch;
	// Resolve an explicit base before any Jira call, so a wrong base fails fast with candidates.
	const resolvedBase = options?.base ? await resolveBaseRef(services.deps.rootDir, options.base) : undefined;
	const baseBranch = awaitingBase ? '待确认' : (resolvedBase?.ref ?? (initialBranch || fallbackBaseBranch));

	return { awaitingBase, initialBranch, baseBranch, resolvedBase };
}

async function loadStartIssue(services: WorkflowServices, jiraKey: string, options?: StartTaskOptions) {
	const imported = options?.issueFile ? await readIssueImport(options.issueFile, jiraKey) : undefined;
	if (imported && !options?.leadSessionId?.trim()) throw new Error('Supply the host session ID with --lead-session');
	const issue = imported
		? structuredClone(imported.issue)
		: slimIssue(await services.deps.tools.jira.getIssue(jiraKey));
	if (isMigrationText(issuePlainText(issue)) && !options?.confirmTarget) {
		throw new AppError(
			'TARGET_NOT_CONFIRMED',
			[
				'This issue looks like a cross-repo migration.',
				`Target repository: ${services.deps.rootDir}`,
				'Confirm this directory is the only repo to modify, then re-run with --confirm-target.',
				'Pass --source <path> when an older repository should stay read-only.',
			].join('\n')
		);
	}
	const directLinks = imported ? issue.links : await services.deps.tools.jira.getIssueLinks(jiraKey);
	const comments = imported ? [] : await services.deps.tools.jira.getIssueComments(jiraKey);
	const commentLinks = comments.flatMap((comment) => commentBodyLinks(comment.body));
	const links = mergeLinks(issue, directLinks, commentLinks);

	return { imported, issue, links };
}

async function enrichFigmaLinks(services: WorkflowServices, links: ExternalLink[], warnings: string[]) {
	for (const link of links.filter((item) => item.type === 'figma')) {
		try {
			const parsed = await services.deps.tools.figma.parseUrl(link.url);
			link.metadata = {
				...(link.metadata ?? {}),
				...(parsed.fileId ? { fileId: parsed.fileId } : {}),
				...(parsed.nodeId ? { nodeId: parsed.nodeId } : {}),
				...(parsed.mode ? { mode: parsed.mode } : {}),
			};
		} catch {
			warnings.push(`Failed to parse Figma link: ${link.url}`);
		}
	}
}

async function prepareStart(services: WorkflowServices, jiraKey: string, options?: StartTaskOptions) {
	const prefixes = services.deps.config.jira.allowedPrefixes;
	assertValidJiraKey(jiraKey, prefixes);
	let enabledDefinitions;
	if (options?.enabledSkills?.length) {
		if (!options.issueFile) throw new Error('--enable-skill requires a portable start with --issue');
		enabledDefinitions = await resolveDefinitions(options.enabledSkills);
	}

	const base = await resolveStartBase(services, options);
	if (options?.group) assertGroupId(options.group);
	const { awaitingBase, initialBranch, baseBranch, resolvedBase } = base;
	const { imported, issue, links } = await loadStartIssue(services, jiraKey, options);
	const classification = classify({ ...issue, links }, options?.profile, [
		...(options?.signals ?? []),
		...(options?.sourceRoot || options?.group ? ['crossRepository' as const] : []),
	]);

	const warnings: string[] = [...(resolvedBase?.warnings ?? [])];
	await enrichFigmaLinks(services, links, warnings);
	if (!awaitingBase && !initialBranch && !resolvedBase) {
		await services.deps.gitService.checkoutBaseBranch(baseBranch);
		await services.deps.gitService.pullBaseBranch(baseBranch);
	}
	const baseSha = awaitingBase
		? ''
		: imported
			? (resolvedBase?.sha ?? (await simpleGit(services.deps.rootDir).revparse(['HEAD'])))
			: undefined;
	const branch = renderBranchName(jiraKey, services.deps.config.branchPattern);

	return { ...base, imported, issue, classification, enabledDefinitions, baseSha, branch, warnings };
}

async function initializeRun(
	services: WorkflowServices,
	jiraKey: string,
	start: Awaited<ReturnType<typeof prepareStart>>,
	options?: StartTaskOptions
) {
	const {
		imported,
		issue,
		classification,
		enabledDefinitions,
		baseSha,
		branch,
		awaitingBase,
		initialBranch,
		baseBranch,
		resolvedBase,
	} = start;
	const store = services.deps.taskStore;
	const runId = randomUUID();
	const definitions = imported
		? await snapshotDefinitions(
				services.deps.rootDir,
				path.join(services.deps.stateRoot, 'tasks', jiraKey),
				runId,
				options,
				enabledDefinitions,
				classification
			)
		: undefined;

	if (!awaitingBase) await services.deps.gitService.createBranch(branch, resolvedBase?.sha);
	const currentBranch = await services.deps.gitService.getCurrentBranch();

	const requirement = imported ? { ...imported, issue } : { version: '1.0.0' as const, issue, materials: [] };
	await store.saveRequirement(jiraKey, requirement);
	const progress: ProgressState = {
		awaitingBase,
		runId,
		sensitiveRequirements: requirementRisks(issue, classification.signals.includes('permissionChange')),
		classification,
		...(imported
			? {
					portable: {
						runId,
						baseSha: baseSha!,
						leadSessionId: options!.leadSessionId!,
						definitions,
					},
				}
			: {}),
		jiraKey,
		branch,
		commits: [],
		status: 'initialized',
		statusHistory: [{ status: 'initialized', at: new Date().toISOString() }],
		targetRoot: services.deps.rootDir,
		sourceRoot: options?.sourceRoot,
		...(resolvedBase && {
			baseRef: resolvedBase.ref,
			...(resolvedBase.remoteBranch && { baseRemoteBranch: resolvedBase.remoteBranch }),
		}),
		...(options?.group && { group: options.group }),
	};
	await store.saveProgress(jiraKey, progress);

	await store.appendLog(
		jiraKey,
		'start.log',
		`Initialized ${jiraKey} from ${initialBranch} via ${baseBranch} onto ${currentBranch}; target=${services.deps.rootDir}; source=${options?.sourceRoot ?? 'none'}`
	);
	if (isMigrationText(issuePlainText(issue))) {
		await store.writeReport(
			jiraKey,
			'parity.md',
			parityChecklistTemplate(jiraKey, services.deps.rootDir, options?.sourceRoot)
		);
	}
	if (options?.group) await services.groups.join(options.group, jiraKey, groupMember(services, progress));

	return { currentBranch, definitions };
}

async function syncStartMemory(root: string, warnings: string[]) {
	if (!(await ensureProjectMemory(root).catch(() => false)))
		warnings.push('Project memory inactive. Check local library status. Workflow can continue.');
	try {
		const warning = await syncProjectGuidance(root, await loadProjectRules(root, []));
		if (warning) warnings.push(warning);
	} catch {
		warnings.push('Project guidance unavailable at start. Retry during context.');
	}
}

export async function selectBase(services: WorkflowServices, key: string, base: string) {
	const { taskStore, gitService, rootDir } = services.deps;
	const p = await taskStore.loadProgress(key);
	if (!p?.awaitingBase || !p.portable || p.status !== 'initialized' || p.targetRoot !== rootDir)
		throw new AppError('PLAN_INVALID', 'Only a registered task awaiting a base can create its branch.');
	const resolved = await resolveBaseRef(rootDir, base);
	await gitService.ensureCleanWorktree();
	await gitService.createBranch(p.branch, resolved.sha);
	p.portable.baseSha = resolved.sha;
	p.baseRef = resolved.ref;
	p.baseRemoteBranch = resolved.remoteBranch;
	delete p.awaitingBase;
	await taskStore.saveProgress(key, p);
	await taskStore.appendLog(
		key,
		'start.log',
		'Created ' + p.branch + ' from ' + resolved.ref + ' at ' + resolved.sha
	);
	return { jiraKey: key, branch: p.branch, base: resolved.ref, sha: resolved.sha, warnings: resolved.warnings };
}

function mergeLinks(issue: JiraIssueContext, links: ExternalLink[], commentLinks: ExternalLink[]): ExternalLink[] {
	const seen = new Set<string>();
	const merged = [...issue.links, ...links, ...commentLinks].filter((link) => {
		if (seen.has(link.url)) {
			return false;
		}
		seen.add(link.url);
		return true;
	});
	issue.links = merged;
	return merged;
}

function commentBodyLinks(body: string): ExternalLink[] {
	const urls = body.match(/https?:\/\/[^\s)]+/g) ?? [];
	return urls.map((url) => ({
		type: url.includes('figma.com') ? 'figma' : url.includes('confluence') ? 'confluence' : 'other',
		url,
		source: 'comment',
		title: url,
	}));
}
