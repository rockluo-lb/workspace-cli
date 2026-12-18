import fs from 'fs-extra';
import path from 'node:path';
import { briefSchema, CONTRACT_VERSION, type ContextSource, type RoleBrief } from '../contracts/brief-schema.js';
import { devOwner } from '../contracts/dev.js';
import { resolveDefinitions } from '../definitions/resolver.js';
import { memoryNotice, selectMemory } from '../memory/brief-memory.js';
import { latestHandoffByStep } from '../memory/lessons.js';
import { activeRequirements, renderPlanTrace } from '../planning/plan-trace.js';
import { loadProjectRules } from '../repo/project-rules.js';
import type {
	BriefOptions,
	ExecutionPlan,
	JiraIssueContext,
	PortableDefinitions,
	ProgressState,
} from '../shared/types.js';
import { acceptanceMapping, renderAcceptanceMapping } from './acceptance.js';
import { sharedSource, type Snapshot } from './artifacts.js';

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
			'回复和结果 JSON 中的摘要、交接、问题、评审建议、验证观察及阻塞原因直接用简体中文撰写。原始证据、标识符、命令、路径和枚举保持原样。',
			'发现实现偏差或缺少设计稿时，在结果 deviations 数组逐项记录稳定 id、kind（implementation 或 design-gap）、expected、observed、disposition，可附 source、evidence。复核同一项沿用原 id，明确临时处理和待确认点。阻塞问题仍须上报。',
			...(options.role === 'coding'
				? [
						devOwner(plan.steps.find((s) => s.id === options.stepId)!).startsWith('infra')
							? '基建 Dev：先核对现有组件和调用方。优先复用、组合和现有配置，仅在有明确共享需求时开发通用能力并交接兼容约束。'
							: '业务 Dev：复用已确定的公共能力，负责页面、业务逻辑、接口接入、权限和异常交互。涉及共享契约修改先反馈负责人。',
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
				? ' Return one acceptance outcome per criterion as passed, failed, blocked or not-covered. Passed requires evidence with a reference and observation. If verificationMethods are specified, include a matching evidence.kind, and other outcomes require a reason.'
				: '';
	const trace = renderPlanTrace(brief);
	const traceInstructions = brief.requirementRevisions?.length
		? ' Apply active decisions to their linked criteria and retain the original Jira criterion IDs in your result.'
		: '';
	const findingInstructions =
		brief.acceptanceTrace && brief.role === 'branch-review'
			? ' Include the trigger, impact, and concrete evidence for must-fix findings. When passing, give checked evidence and list any unreviewed scope explicitly.'
			: '';
	return `# ${brief.role}: ${brief.jiraKey}\n\n${brief.summary}\n\n${sourceInstructions}${reviewInstructions}${attachmentInstructions}${acceptanceInstructions}${traceInstructions}${findingInstructions} Use this brief and its referenced materials. ${brief.lessons.length ? memoryNotice + ' ' : ''}Return open questions to lead. Return compact JSON with attemptId, verdict, summary, openQuestions and role evidence. The CLI generates the report.\n\n## Acceptance criteria\n${acceptance}\n\n${trace ? `${trace}\n\n` : ''}## Canonical input\n\nThe following is the same validated data as brief.json.\n\n\`\`\`json\n${JSON.stringify(brief, null, 2)}\n\`\`\`\n`;
}
