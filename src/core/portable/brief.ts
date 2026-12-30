import fs from 'fs-extra';
import path from 'node:path';
import { devOwner } from '../../contracts/dev.js';
import { briefSchema, CONTRACT_VERSION, type ContextSource, type RoleBrief } from '../contracts/brief-schema.js';
import { resolveDefinitions } from '../definitions/resolver.js';
import { shellQuote } from '../execution/files-placeholder.js';
import { memoryNotice, selectMemory } from '../memory/brief-memory.js';
import { latestHandoffByStep } from '../memory/lessons.js';
import { activeRequirements } from '../planning/plan-trace.js';
import { guidanceIndex, loadProjectRules, type ProjectRules } from '../repo/project-rules.js';
import { resolveStateBaseDir, workspaceId } from '../shared/state-paths.js';
import type {
	BriefOptions,
	ExecutionPlan,
	JiraIssueContext,
	PortableDefinitions,
	ProgressState,
} from '../shared/types.js';
import { requirementFile } from '../state/task-store.js';
import { acceptanceMapping } from './acceptance.js';
import { sharedSource, type Snapshot } from './artifacts.js';

export function visualBrowserPolicy(root: string) {
	const dir = path.join(resolveStateBaseDir(), 'visual-chrome', workspaceId(root));
	const launcher =
		process.platform === 'darwin'
			? 'open -na "Google Chrome" --args'
			: process.platform === 'win32'
				? 'chrome.exe'
				: 'google-chrome';
	const profile = process.platform === 'win32' ? JSON.stringify(dir) : shellQuote(dir);
	return [
		'For authorized local or test UI checks, default to external desktop Google Chrome with a dedicated project profile. Never use a personal profile or the built-in browser.',
		`Launch: ${launcher} --user-data-dir=${profile} --disable-web-security --no-first-run --no-default-browser-check about:blank`,
		'Confirm both flags in chrome://version before reuse. Prefer Tencent BrowserSkill in this exact profile. Run bsk browsers --json (also check ~/.local/bin/bsk), then bsk session start --browser <instance_id> --no-focus --json only for the confirmed instance. Stop only that session.',
		'If the extension is missing, use another authorized driver in this isolated Chrome or report the blocker. Never copy cookies. Use normal security for production, unrelated sites and checks of cross-origin behavior. Disclose the mode in visual evidence.',
	].join('\n');
}

function roleMaterials(plan: ExecutionPlan, options: BriefOptions) {
	const selectedStep = plan.steps.find((step) => step.id === options.stepId);
	const files =
		options.role === 'coding'
			? (selectedStep?.expectedFiles ?? [])
			: plan.steps.flatMap((step) => step.expectedFiles);
	const acceptanceTrace = acceptanceMapping(plan)?.filter(
		(criterion) => options.role !== 'coding' || criterion.stepIds.includes(options.stepId!)
	);
	const matchesStep = (record: { stepIds: number[]; acceptanceIds: string[] }) =>
		options.role !== 'coding' ||
		record.stepIds.includes(options.stepId!) ||
		acceptanceTrace?.some(({ id }) => record.acceptanceIds.includes(id));
	const requirementRevisions = activeRequirements(plan.requirementRevisions).filter(matchesStep);
	const sharedImpacts = plan.sharedImpacts?.filter(matchesStep);
	const steps = plan.steps.map(({ status: _status, rationale: _rationale, origin: _origin, ...step }) => step);

	function includeHandoff(stepId: number) {
		if (!selectedStep || options.role !== 'coding') return true;
		const prior = plan.steps.find((step) => step.id === stepId);
		return (
			!!prior &&
			(prior.id === selectedStep.id ||
				prior.expectedFiles.some((file) => files.includes(file)) ||
				prior.acceptanceIds?.some((id) => selectedStep.acceptanceIds?.includes(id)) ||
				plan.sharedImpacts?.some(
					({ stepIds }) => stepIds.includes(prior.id) && stepIds.includes(selectedStep.id)
				))
		);
	}
	return { selectedStep, files, acceptanceTrace, requirementRevisions, sharedImpacts, steps, includeHandoff };
}

interface BriefInput {
	projectRules?: ProjectRules;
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
	reviewContext: NonNullable<RoleBrief['reviewContext']> & { history: string };
	planPath?: string;
	checkReportPath?: string;
}

// Source numbering is part of the hashed brief. Append snapshots in document order.
function briefSources(history: string) {
	const sources: ContextSource[] = [];
	function append(kind: ContextSource['kind'], snapshot: Omit<ContextSource, 'id' | 'kind'>) {
		const item = { id: `source-${sources.length + 1}`, kind, ...snapshot };
		sources.push(item);
		return item;
	}
	async function source(kind: ContextSource['kind'], reference: string, content: string) {
		return append(kind, await sharedSource(history, reference, content));
	}
	const rules: RoleBrief['rules'] = [];
	return { sources, rules, source, append };
}
type BriefSources = ReturnType<typeof briefSources>;

async function definitionSources(
	{ append, rules, source }: BriefSources,
	definitions: PortableDefinitions | undefined,
	role: BriefOptions['role']
) {
	if (definitions) {
		const skills = definitions.skills.filter((skill) => skill.roles.includes(role));
		const pinned: PortableDefinitions['documents'] = [...definitions.documents, ...skills];
		for (const { reference, snapshotPath, contentHash, requiredFor } of pinned) {
			const required = requiredFor?.includes(role) ?? true;
			const { id } = append('rule', { reference, snapshotPath, contentHash });
			rules.push({ sourceId: id, required });
		}
		for (const skill of skills) {
			for (const attachment of skill.attachments ?? []) {
				append('attachment', attachment);
			}
		}
	} else {
		const contract = (await resolveDefinitions()).teamContract;
		await source('rule', 'roles.contract.md', contract.content);
	}
}

async function projectSources({ rules, source }: BriefSources, projectRules: ProjectRules, role: BriefOptions['role']) {
	async function rule(file: string, content: string, required: boolean) {
		const item = await source('rule', file, content);
		rules.push({ sourceId: item.id, required });
	}
	if (role === 'plan-review' || role === 'lead') {
		const index = guidanceIndex(projectRules);
		if (index) await rule('Project guidance (current)', index, true);
	}
	if (projectRules.agentsMd) await rule('AGENTS.md', projectRules.agentsMd, true);
	for (const item of projectRules.applied) await rule(item.file, item.content, true);
	for (const item of projectRules.onDemand) await rule(item.file, item.content, false);
}

async function memorySources({ source }: BriefSources, input: BriefInput, projectRules: ProjectRules) {
	const { root, issue, progress, options, plan } = input;
	const lessons = [];
	const memory = await selectMemory(root, issue, progress, options, plan);
	const suggested = memory.selection?.guidance.filter((file) =>
		[...projectRules.onDemand, ...(projectRules.declared ? [] : (projectRules.skills ?? []))].some(
			(rule) => rule.file === file && !rule.manualOnly
		)
	);
	for (const lesson of memory.lessons) {
		lessons.push({
			id: lesson.id,
			sourceId: (await source('lesson', lesson.id, JSON.stringify(lesson))).id,
			text: lesson.text,
			scope: lesson.scope,
			...('version' in lesson && { version: lesson.version, reason: lesson.reason }),
		});
	}
	return { lessons, suggested, selection: memory.selection };
}

async function reviewSources({ source }: BriefSources, input: BriefInput) {
	const previousReviewSource = input.reviewContext.previousReviewPath
		? await source(
				'handoff',
				'Prior review receipt',
				await fs.readFile(input.reviewContext.previousReviewPath, 'utf8')
			)
		: undefined;
	const planSource = input.planPath
		? await source('decision', 'Current plan revision', await fs.readFile(input.planPath, 'utf8'))
		: undefined;
	const checkSource = input.checkReportPath
		? await source('decision', 'Plan diagnostic checks', await fs.readFile(input.checkReportPath, 'utf8'))
		: undefined;
	const reviewContext = {
		contextVersion: input.reviewContext.contextVersion,
		issueVersion: input.reviewContext.issueVersion,
		reviewerSessionId: input.reviewContext.reviewerSessionId,
		previousReviewAttemptId: input.reviewContext.previousReviewAttemptId,
		previousReviewPath: previousReviewSource?.snapshotPath,
	};
	return { reviewContext, planPath: planSource?.snapshotPath, checkReportPath: checkSource?.snapshotPath };
}

function roleAssignment(
	input: BriefInput,
	steps: ReturnType<typeof roleMaterials>['steps'],
	review: Awaited<ReturnType<typeof reviewSources>>
) {
	const { options } = input;
	switch (options.role) {
		case 'coding':
			return { step: steps.find((step) => step.id === options.stepId) };
		case 'verify':
			return { step: null, commands: input.commands };
		case 'branch-review':
			return { step: null, steps, reviewBaseSha: input.reviewBaseSha ?? input.progress.portable!.baseSha };
		case 'plan-review':
			return { step: null, steps, planPath: review.planPath, checkReportPath: review.checkReportPath };
		case 'lead':
			return { step: null, steps };
	}
}

function briefNotes(
	{ options, root }: BriefInput,
	{ selectedStep, requirementRevisions }: ReturnType<typeof roleMaterials>,
	{ lessons, suggested }: Awaited<ReturnType<typeof memorySources>>
) {
	return [
		...(requirementRevisions.length
			? [
					'Apply active requirement revisions to linked steps and criteria before older descriptions, decisions or handoffs.',
				]
			: []),
		...(options.role === 'verify'
			? [
					visualBrowserPolicy(root),
					'Retain final visual checks via vibe screenshot KEY --from FILE --name STATE [--mock]. Cite its reference with kind visual and a Chinese observation.',
				]
			: []),
		...(lessons.length ? [memoryNotice] : []),
		...(suggested?.length
			? ['Relevant project references, consult only when applicable: ' + suggested.join(', ')]
			: []),
		'Write human-readable replies, handoffs, questions, review feedback, observations and blockers directly in Simplified Chinese. Preserve raw evidence, identifiers, commands, paths and enum values.',
		'Check applicable project rules and existing patterns first. Apply settled defaults without a TODO. Report actual conflicts, implementation deviations and missing designs in deviations with stable id, kind (implementation or design-gap), expected, observed and disposition. Use priority blocking for unresolved delivery blockers, important by default or advisory for suggestions. Include source and evidence when available. Reviewers and verifiers should name the responsible dev. Reuse IDs on follow-up and flag unresolved blockers.',
		...(options.role === 'coding'
			? [
					'Comment only to explain a non-obvious critical constraint or why the implementation deviates from the expected behavior. Skip comments that restate the code.',
					devOwner(selectedStep!).startsWith('infra')
						? 'Infrastructure Dev: inspect existing components and callers. Prefer reuse, composition and configuration. Build shared capabilities only for demonstrated needs and hand off compatibility constraints.'
						: 'Business Dev: use agreed shared capabilities for pages, logic, APIs, permissions and failure states. Consult Lead before changing a shared contract.',
				]
			: []),
		...(options.notes ?? []),
	];
}

export async function assembleBrief(input: BriefInput): Promise<RoleBrief> {
	const { root, taskDir, attemptDir, progress, plan, issue, options } = input;
	const portable = progress.portable!;
	const collection = briefSources(input.reviewContext.history);
	const { source, rules, sources } = collection;
	await definitionSources(collection, portable.definitions, options.role);
	const { snapshotPath: contextPath } = await source(
		'issue',
		issue.key,
		await fs.readFile(path.join(taskDir, requirementFile), 'utf8')
	);
	await source('code', 'repo-context.json', await fs.readFile(path.join(taskDir, 'repo-context.json'), 'utf8'));
	const materials = roleMaterials(plan, options);
	const { files, acceptanceTrace, requirementRevisions, sharedImpacts, steps, includeHandoff } = materials;
	const projectRules = input.projectRules ?? (await loadProjectRules(root, files));
	await projectSources(collection, projectRules, options.role);
	const memory = await memorySources(collection, input, projectRules);
	const decisions = [];
	for (const decision of plan.decisions ?? []) {
		decisions.push({
			...decision,
			source: decision.source ?? ('lead' as const),
			sourceId: (await source('decision', `${issue.key} plan.decisions`, JSON.stringify(decision))).id,
		});
	}
	const handoff = [];
	const log = path.join(taskDir, 'logs/handoff.md');
	for (const entry of latestHandoffByStep((await fs.pathExists(log)) ? await fs.readFile(log, 'utf8') : '')) {
		if (!includeHandoff(entry.stepId)) continue;
		handoff.push({
			from: 'coding' as const,
			sourceId: (await source('handoff', `${issue.key} step ${entry.stepId}`, entry.text)).id,
			summary: entry.text,
		});
	}
	const review = await reviewSources(collection, input);
	const base = {
		contractVersion: CONTRACT_VERSION,
		briefVersion: CONTRACT_VERSION,
		runId: portable.runId,
		attemptId: input.attemptId,
		jiraKey: issue.key,
		summary: issue.summary,
		spec: plan.spec,
		classification: progress.classification,
		acceptanceCriteria:
			options.role === 'coding' && acceptanceTrace
				? acceptanceTrace.map((item) => item.text)
				: issue.acceptanceCriteria,
		acceptanceTrace,
		...(requirementRevisions.length && { requirementRevisions }),
		...(sharedImpacts?.length && { sharedImpacts }),
		contextPath,
		reportPath: path.join(attemptDir, 'report.md'),
		repository: { root, baseSha: portable.baseSha, headSha: input.snapshot.headSha },
		diffRange: `${options.role === 'branch-review' ? (input.reviewBaseSha ?? portable.baseSha) : portable.baseSha}..${input.snapshot.headSha}`,
		rules,
		lessons: memory.lessons,
		...(memory.selection && { memory: memory.selection.summary }),
		decisions,
		notes: briefNotes(input, materials, memory),
		handoff,
		contextSources: sources,
	};
	const extra = roleAssignment(input, steps, review);
	return briefSchema.parse({ ...base, reviewContext: review.reviewContext, role: options.role, ...extra });
}

// Leave decisions blank. A template must never assert a passing result or invent evidence.
export function resultTemplate(brief: RoleBrief) {
	if (brief.role === 'lead') return;
	const base = { attemptId: brief.attemptId, verdict: '', summary: '', openQuestions: [] };
	if (brief.role === 'coding') return base;
	const acceptance = brief.acceptanceTrace?.map(({ id }) => ({ id, status: '', evidence: [] }));
	if (brief.role === 'verify') return { ...base, acceptance, missingCommands: [] };
	return {
		...base,
		acceptance,
		findings: [],
		resolvedFindingIds: [],
		...(brief.role === 'branch-review' && { checked: [], unreviewed: [] }),
	};
}

export function requiredSources({ rules, contextSources }: RoleBrief) {
	const required = new Set(rules.filter((r) => r.required).map((r) => r.sourceId));
	return contextSources.filter((s) => required.has(s.id) || (!rules.length && s.kind === 'rule'));
}

// Keep the full, hashed brief authoritative. Only the delivery view is reduced.
export function focusedBrief(brief: RoleBrief, fullPath: string) {
	const {
		contextSources: _sources,
		rules: _rules,
		memory: _memory,
		handoff,
		lessons,
		acceptanceCriteria,
		acceptanceTrace,
		spec,
		decisions,
		...assignment
	} = brief;
	return {
		...assignment,
		acceptance: acceptanceTrace ?? acceptanceCriteria,
		decisions: decisions.map(({ question, answer }) => ({ question, answer })),
		scope: spec && {
			expected: spec.expectedBehavior,
			include: spec.inScope,
			exclude: spec.outOfScope,
			constraints: spec.constraints,
			questions: spec.openQuestions,
		},
		requiredSources: requiredSources(brief),
		lessons: lessons.map((l) => l.text),
		latestHandoff: handoff.at(-1)?.summary,
		fullPath,
		instructions:
			'Read required sources once per hash. Reviewers must inspect the plan or diff and prior review when provided. Consult fullPath for detailed spec, older handoffs, optional rules, attachments, design and source references as relevant. Load large files by section or design node. Report missing context instead of guessing.' +
			(brief.role === 'plan-review'
				? ' Use the current project guidance index over older context. Check relevant rules and existing patterns before recording gaps. Do not create TODOs for settled conventions.'
				: ''),
	};
}
