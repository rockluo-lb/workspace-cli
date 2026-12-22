import fs from 'fs-extra';
import path from 'node:path';
import { devOwner } from '../../contracts/dev.js';
import { briefSchema, CONTRACT_VERSION, type ContextSource, type RoleBrief } from '../contracts/brief-schema.js';
import { resolveDefinitions } from '../definitions/resolver.js';
import { memoryNotice, selectMemory } from '../memory/brief-memory.js';
import { latestHandoffByStep } from '../memory/lessons.js';
import { activeRequirements, renderPlanTrace } from '../planning/plan-trace.js';
import { guidanceIndex, loadProjectRules, type ProjectRules } from '../repo/project-rules.js';
import type {
	BriefOptions,
	ExecutionPlan,
	JiraIssueContext,
	PortableDefinitions,
	ProgressState,
} from '../shared/types.js';
import { requirementPath } from '../state/task-store.js';
import { acceptanceMapping, renderAcceptanceMapping } from './acceptance.js';
import { sharedSource, type Snapshot } from './artifacts.js';

export const visualBrowserPolicy =
	"Use external desktop Google Chrome for browser-based visual checks. Never use the agent's built-in browser. If Chrome is unavailable or login is required, report the blocker to Lead and continue independent checks.";

export async function assembleBrief(input: {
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
}): Promise<RoleBrief> {
	const { root, taskDir, attemptDir, progress, plan, issue, options } = input;
	const portable = progress.portable!;
	const sources: ContextSource[] = [];
	async function source(kind: ContextSource['kind'], reference: string, content: string) {
		const id = `source-${sources.length + 1}`;
		const snapshot = await sharedSource(input.reviewContext.history, reference, content);
		sources.push({ id, kind, ...snapshot });
		return id;
	}
	const rules: RoleBrief['rules'] = [];
	if (portable.definitions) {
		const pinned: PortableDefinitions['documents'] = [
			...portable.definitions.documents,
			...portable.definitions.skills.filter((skill) => skill.roles.includes(options.role)),
		];
		for (const { reference, snapshotPath, contentHash, requiredFor } of pinned) {
			const required = requiredFor?.includes(options.role) ?? true;
			const id = `source-${sources.length + 1}`;
			sources.push({ id, kind: 'rule', reference, snapshotPath, contentHash });
			rules.push({ sourceId: id, required });
		}
		for (const skill of portable.definitions?.skills ?? []) {
			if (!skill.roles.includes(options.role)) continue;
			for (const attachment of skill.attachments ?? []) {
				sources.push({ id: `source-${sources.length + 1}`, kind: 'attachment', ...attachment });
			}
		}
	} else {
		const contract = (await resolveDefinitions()).teamContract;
		await source('rule', 'roles.contract.md', contract.content);
	}
	await source('issue', issue.key, await fs.readFile(await requirementPath(taskDir), 'utf8'));
	const context = await fs.readFile(path.join(taskDir, 'reports/context.md'), 'utf8');
	await source('issue', `${issue.key} context`, context);
	const contextPath = sources[sources.length - 1]!.snapshotPath;
	const selectedStep = plan.steps.find((step) => step.id === options.stepId);
	const files =
		options.role === 'coding'
			? (selectedStep?.expectedFiles ?? [])
			: plan.steps.flatMap((step) => step.expectedFiles);
	const projectRules = input.projectRules ?? (await loadProjectRules(root, files));
	if (options.role === 'plan-review' || options.role === 'lead') {
		const index = guidanceIndex(projectRules);
		if (index) rules.push({ sourceId: await source('rule', 'Project guidance (current)', index), required: true });
	}
	if (projectRules.agentsMd)
		rules.push({
			sourceId: await source('rule', 'AGENTS.md', projectRules.agentsMd),
			required: true,
		});
	for (const rule of [...projectRules.applied, ...projectRules.onDemand]) {
		rules.push({
			sourceId: await source('rule', rule.file, rule.content),
			required: projectRules.applied.includes(rule),
		});
	}
	const lessons = [];
	const memory = await selectMemory(root, issue, progress, options, plan);
	for (const lesson of memory.lessons) {
		lessons.push({
			id: lesson.id,
			sourceId: await source('lesson', lesson.id, JSON.stringify(lesson)),
			text: lesson.text,
			scope: lesson.scope,
			...('version' in lesson && { version: lesson.version, reason: lesson.reason }),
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
	const previousReviewSource = input.reviewContext?.previousReviewPath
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
	const acceptanceTrace = acceptanceMapping(plan)?.filter(
		(criterion) => options.role !== 'coding' || criterion.stepIds.includes(options.stepId!)
	);
	const matchesStep = (record: { stepIds: number[]; acceptanceIds: string[] }) =>
		options.role !== 'coding' ||
		record.stepIds.includes(options.stepId!) ||
		acceptanceTrace?.some(({ id }) => record.acceptanceIds.includes(id));
	const requirementRevisions = activeRequirements(plan.requirementRevisions).filter(matchesStep);
	const sharedImpacts = plan.sharedImpacts?.filter(matchesStep);
	const base = {
		contractVersion: CONTRACT_VERSION,
		briefVersion: CONTRACT_VERSION,
		runId: portable.runId,
		attemptId: input.attemptId,
		jiraKey: issue.key,
		summary: issue.summary,
		spec: plan.spec,
		classification: progress.classification,
		acceptanceCriteria: issue.acceptanceCriteria,
		acceptanceTrace,
		...(requirementRevisions.length && { requirementRevisions }),
		...(sharedImpacts?.length && { sharedImpacts }),
		contextPath,
		reportPath: path.join(attemptDir, 'report.md'),
		repository: { root, baseSha: portable.baseSha, headSha: input.snapshot.headSha },
		diffRange: `${options.role === 'branch-review' ? (input.reviewBaseSha ?? portable.baseSha) : portable.baseSha}..${input.snapshot.headSha}`,
		rules,
		lessons,
		...(memory.selection && { memory: memory.selection.summary }),
		decisions,
		notes: [
			...(options.role === 'verify' ? [visualBrowserPolicy] : []),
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
		],
		handoff,
		contextSources: sources,
	};
	const reviewContext = {
		contextVersion: input.reviewContext.contextVersion,
		issueVersion: input.reviewContext.issueVersion,
		reviewerSessionId: input.reviewContext.reviewerSessionId,
		previousReviewAttemptId: input.reviewContext.previousReviewAttemptId,
		previousReviewPath: input.reviewContext.previousReviewPath
			? sources.find((item) => item.id === previousReviewSource)?.snapshotPath
			: undefined,
	};
	const steps = plan.steps.map(({ status: _status, rationale: _rationale, origin: _origin, ...step }) => step);
	const extra =
		options.role === 'coding'
			? { step: steps.find((step) => step.id === options.stepId) }
			: options.role === 'verify'
				? { step: null, commands: input.commands }
				: options.role === 'branch-review'
					? { step: null, steps, reviewBaseSha: input.reviewBaseSha ?? portable.baseSha }
					: options.role === 'plan-review'
						? {
								step: null,
								steps,
								planPath: sources.find((item) => item.id === planSource)?.snapshotPath,
								checkReportPath: sources.find((item) => item.id === checkSource)?.snapshotPath,
							}
						: { step: null, steps };
	return briefSchema.parse({ ...base, reviewContext, role: options.role, ...extra });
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

export function renderPortableBrief(brief: RoleBrief): string {
	const sourceInstructions =
		'Read required sources once per content hash. Apply the shared contract and your assigned role card. Open optional sources only when relevant.';
	const reviewInstructions = brief.reviewContext?.previousReviewPath
		? ' Read the prior review receipt and explicitly close or carry forward its findings.'
		: '';
	const attachmentInstructions = brief.contextSources.some((source) => source.kind === 'attachment')
		? ' Open skill-relative references from the retained skill location. Attachment snapshots may contain binary files. Use their listed snapshot paths.'
		: '';
	const acceptance = brief.acceptanceTrace
		? renderAcceptanceMapping(brief.acceptanceTrace) || 'No acceptance criteria assigned to this step.'
		: brief.acceptanceCriteria.map((item) => `- ${item}`).join('\n');
	const acceptanceInstructions = !brief.acceptanceTrace
		? ''
		: brief.role === 'plan-review' || brief.role === 'branch-review'
			? ' Return one acceptance outcome per criterion as covered, failed, blocked or not-covered. Covered requires evidence with a reference and observation, and other outcomes require a reason.'
			: brief.role === 'verify'
				? ' For visual checks, capture and inspect only the final UI state. Run vibe screenshot KEY --from FILE --name STATE [--mock] and use its reference with kind visual and a Chinese observation. Return one acceptance outcome per criterion as passed, failed, blocked or not-covered. Passed requires evidence with a reference and observation. If verificationMethods are specified, include a matching evidence.kind, and other outcomes require a reason.'
				: '';
	const trace = renderPlanTrace(brief);
	const traceInstructions = brief.requirementRevisions?.length
		? ' Apply active decisions to their linked criteria and retain the original Jira criterion IDs in your result.'
		: '';
	const findingInstructions =
		brief.acceptanceTrace && brief.role === 'branch-review'
			? ' Include the trigger, impact, and concrete evidence for must-fix findings. When passing, give checked evidence and list any unreviewed scope explicitly.'
			: '';
	return `# ${brief.role}: ${brief.jiraKey}\n\n${brief.summary}\n\n${sourceInstructions}${reviewInstructions}${attachmentInstructions}${acceptanceInstructions}${traceInstructions}${findingInstructions} Use this brief and its referenced materials. ${brief.lessons.length ? memoryNotice + ' ' : ''}Return open questions to lead. Return compact JSON only. Fill resultTemplate with a pass, fail or blocked verdict and a Chinese summary. Supply actual evidence for positive outcomes and a reason for each other outcome. Never write report.md or edit attempt files. The CLI generates the report.\n\n## Acceptance criteria\n${acceptance}\n\n${trace ? `${trace}\n\n` : ''}## Canonical input\n\nThe following is the same validated data as brief.json.\n\n\`\`\`json\n${JSON.stringify(brief, null, 2)}\n\`\`\`\n`;
}

// Keep the full, hashed brief authoritative. Only the delivery view is reduced.
export function focusedBrief(brief: RoleBrief, fullPath: string) {
	const {
		contextSources,
		rules,
		handoff,
		lessons,
		acceptanceCriteria,
		acceptanceTrace,
		spec,
		decisions,
		...assignment
	} = brief;
	const required = new Set(rules.filter((r) => r.required).map((r) => r.sourceId));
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
		requiredSources: contextSources.filter((s) => required.has(s.id) || (!rules.length && s.kind === 'rule')),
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
