import fs from 'fs-extra';
import path from 'node:path';
import { TaskGroupStore, type TaskGroup } from '../group/task-group.js';
import { AppError } from '../shared/errors.js';
import type {
	ActualRecord,
	AiUsageMode,
	EstimateConfidence,
	EstimateRecord,
	EstimateRole,
	ExecutionPlan,
	ProgressState,
	TaskStatus,
	VarianceReason,
	WorkflowOrchestratorDeps,
} from '../shared/types.js';
import { FileTaskStore } from '../state/task-store.js';

export const ESTIMATE_ROLES = ['dev', 'qa'] as const;
export const CONFIDENCE_LEVELS = ['low', 'medium', 'high'] as const;
export const USAGE_MODES = ['none', 'assisted', 'agent-led'] as const;
export const VARIANCE_REASONS = [
	'requirement-change',
	'technical-complexity',
	'legacy-code',
	'ai-output-quality',
	'integration-environment',
	'rework-defects',
	'estimation-error',
	'other',
] as const;

/** vibe statuses grouped into the SDLC phases they belong to. */
const PHASES: Array<{ phase: string; statuses: TaskStatus[] }> = [
	{ phase: 'Phase 1 — Requirements & Analysis', statuses: ['initialized', 'context_ready'] },
	{ phase: 'Phase 2 — Solution Design & Planning', statuses: ['planned', 'reviewing', 'plan_approved'] },
	{ phase: 'Phase 3 — Development & Verification', statuses: ['coding', 'code_review'] },
	{ phase: 'Phase 4 — Code Review & QA Handover', statuses: ['verifying', 'pr_ready'] },
];
const STATUS_ORDER: TaskStatus[] = [
	'initialized',
	'context_ready',
	'planned',
	'reviewing',
	'plan_approved',
	'coding',
	'code_review',
	'failed',
	'verifying',
	'pr_ready',
	'aborted',
];
const IMPLEMENTATION_STATUSES: TaskStatus[] = ['coding', 'code_review', 'verifying', 'pr_ready'];
/** Above this gap between actual and AI-assisted estimate, a variance reason is required. */
const VARIANCE_TOLERANCE = 0.2;

const NOTES = [
	'Phase elapsed hours are wall-clock time between status changes, not human working hours.',
	'Estimated saving comes from the engineer’s two estimates. It is not an observed or verified saving and must not be reported as ROI.',
	'Agent execution time is recorded separately and never counted as human hours.',
	'Tasks whose data is partial or missing are excluded from team saving rates.',
];
const GROUP_NOTE =
	'Grouped ticket: one estimate covers every repository, and actual hours are the sum of each repository’s reported hours.';

export interface EstimateInput {
	role: EstimateRole;
	withoutAiHours: number;
	withAiHours: number;
	confidence: EstimateConfidence;
	assumptions: string[];
	revise?: boolean;
	reason?: string;
}

export interface CloseInput {
	role: EstimateRole;
	/** `null` records N/A: the engineer could not give reliable hours. */
	hours: number | null;
	varianceReasons: VarianceReason[];
	note?: string;
	skills: string[];
	usageMode?: AiUsageMode;
	agentMinutes?: number;
}

export type DataCompleteness = 'complete' | 'partial' | 'missing';

export interface ProductivityRecord {
	jiraKey: string;
	/** Repository name, or the member repositories joined with `+` for a grouped ticket. */
	repository: string;
	asOf: string;
	closed: boolean;
	status: TaskStatus;
	dataCompleteness: DataCompleteness;
	/** Only complete records with an estimate made before implementation count toward saving rates. */
	eligibleForSavingRate: boolean;
	aiUsageMode: AiUsageMode;
	skillsUsed: string[];
	roles: Array<{
		role: EstimateRole;
		original: EstimateRecord | null;
		latest: EstimateRecord | null;
		revisions: number;
		actual: ActualRecord | null;
		estimatedSavingHours: number | null;
		varianceVsAiEstimateHours: number | null;
	}>;
	phases: Array<{ phase: string; elapsedHours: number; repository: string }>;
	agentExecution: { hours: number | null; source: 'recorded' | 'declared' | 'none' };
	rework: {
		followUpSteps: number;
		tweaks: number;
		scopeExtensions: number;
		externalCommits: number;
		planReviewRounds: number;
		failedVerifications: number;
		branchReviewRounds: number | null;
		failedBranchReviews: number | null;
	};
	group?: {
		id: string;
		members: Array<{
			repository: string;
			status: TaskStatus | 'missing';
			closed: boolean;
			actuals: ActualRecord[];
		}>;
	};
	warnings: string[];
	notes: string[];
}

interface TaskSource {
	store: Pick<FileTaskStore, 'loadProgress' | 'loadPlan'>;
	stateRoot: string;
	repository: string;
}

function hoursBetween(from: string, to: string): number {
	return Math.max(0, (Date.parse(to) - Date.parse(from)) / 3_600_000);
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}

function assertHours(name: string, value: number): void {
	if (!Number.isFinite(value) || value < 0 || value > 2000) {
		throw new AppError('PLAN_INVALID', `${name} must be a number of hours between 0 and 2000.`);
	}
}

function hasHours(actual: ActualRecord | null | undefined): actual is ActualRecord & { hours: number } {
	return typeof actual?.hours === 'number';
}

function csvCell(value: unknown): string {
	const text = value === null || value === undefined ? 'N/A' : String(value);
	return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_HEADER = [
	'Jira Issue Key',
	'Phase / Activity',
	'Owner / Role',
	'Estimated Without AI',
	'Estimated With AI',
	'Actual Hours',
	'AI Usage Mode',
	'AI Skills Used',
	'Estimation Confidence',
	'Variance Reason',
	'Elapsed Hours',
	'Agent Execution Hours',
	'Data Completeness',
	'Repository',
];

export function recordToCsvRows(record: ProductivityRecord): string[][] {
	const skills = record.skillsUsed.join(' ');
	const rows = record.roles.map((role) => [
		record.jiraKey,
		'Task total',
		role.role,
		role.latest?.withoutAiHours,
		role.latest?.withAiHours,
		role.actual?.hours,
		record.aiUsageMode,
		skills,
		role.latest?.confidence,
		role.actual?.varianceReasons.join(' '),
		undefined,
		role.role === 'dev' ? record.agentExecution.hours : undefined,
		record.dataCompleteness,
		record.repository,
	]);
	for (const phase of record.phases) {
		rows.push([
			record.jiraKey,
			phase.phase,
			undefined,
			undefined,
			undefined,
			undefined,
			record.aiUsageMode,
			skills,
			undefined,
			undefined,
			phase.elapsedHours,
			undefined,
			record.dataCompleteness,
			phase.repository,
		]);
	}
	return rows.map((row) => row.map(csvCell));
}

export function toCsv(records: ProductivityRecord[]): string {
	const lines = [CSV_HEADER.map(csvCell), ...records.flatMap(recordToCsvRows)];
	return `${lines.map((line) => line.join(',')).join('\n')}\n`;
}

function roleSummary(role: EstimateRole, estimates: EstimateRecord[], actual: ActualRecord | null) {
	const own = estimates.filter((item) => item.role === role);
	const latest = own.at(-1) ?? null;
	return {
		role,
		original: own.find((item) => item.kind === 'original') ?? null,
		latest,
		revisions: own.filter((item) => item.kind === 'revised').length,
		actual,
		estimatedSavingHours: latest ? round(latest.withoutAiHours - latest.withAiHours) : null,
		varianceVsAiEstimateHours: latest && hasHours(actual) ? round(actual.hours - latest.withAiHours) : null,
	};
}

function rolesIn(estimates: EstimateRecord[], actuals: ActualRecord[]): EstimateRole[] {
	return ESTIMATE_ROLES.filter(
		(role) =>
			role === 'dev' || estimates.some((item) => item.role === role) || actuals.some((item) => item.role === role)
	);
}

/**
 * Per-task productivity record aligned with the engineering framework: engineer estimates,
 * reported actual hours, variance reasons, phase timing, agent time and rework signals.
 * A ticket worked on in several repositories is estimated once on its group and reported once.
 */
export class ProductivityLedger {
	constructor(
		private readonly deps: WorkflowOrchestratorDeps,
		private readonly groups = new TaskGroupStore()
	) {}

	private get local(): TaskSource {
		return {
			store: this.deps.taskStore,
			stateRoot: this.deps.stateRoot,
			repository: path.basename(this.deps.rootDir),
		};
	}

	private async load(jiraKey: string): Promise<{ progress: ProgressState; plan: ExecutionPlan | null }> {
		const progress = await this.deps.taskStore.loadProgress(jiraKey);
		if (!progress) throw new AppError('STATE_CORRUPTED', `Progress not found for ${jiraKey}`);
		return { progress, plan: await this.deps.taskStore.loadPlan(jiraKey) };
	}

	async estimate(jiraKey: string, input: EstimateInput) {
		const { progress } = await this.load(jiraKey);
		if (progress.status === 'aborted') throw new AppError('STATE_CORRUPTED', `Task ${jiraKey} is aborted.`);
		assertHours('--without-ai', input.withoutAiHours);
		assertHours('--with-ai', input.withAiHours);
		const group = progress.group ? await this.groups.require(progress.group) : null;
		const productivity = progress.productivity ?? { estimates: [], actuals: [] };
		const estimates = group ? group.estimates : productivity.estimates;
		const original = estimates.find((item) => item.role === input.role && item.kind === 'original');
		if (original && !input.revise) {
			throw new AppError(
				'PLAN_INVALID',
				group
					? `Ticket ${jiraKey} already has a ${input.role} estimate for every repository in group ${group.id}${original.recordedIn ? `, recorded in ${original.recordedIn}` : ''}. Do not estimate it again; record a change with --revise --reason <why>.`
					: `The original ${input.role} estimate is kept as recorded. Record a change with --revise --reason <why>.`
			);
		}
		if (input.revise && !original) {
			throw new AppError('PLAN_INVALID', `There is no original ${input.role} estimate to revise yet.`);
		}
		if (input.revise && !input.reason?.trim()) {
			throw new AppError('PLAN_INVALID', 'A revised estimate needs --reason, for example a scope change.');
		}
		const record: EstimateRecord = {
			role: input.role,
			kind: input.revise ? 'revised' : 'original',
			withoutAiHours: input.withoutAiHours,
			withAiHours: input.withAiHours,
			confidence: input.confidence,
			assumptions: input.assumptions.map((item) => item.trim()).filter(Boolean),
			...(input.revise ? { reason: input.reason!.trim() } : {}),
			at: new Date().toISOString(),
			beforeImplementation: progress.commits.length === 0 && !IMPLEMENTATION_STATUSES.includes(progress.status),
			recordedIn: this.local.repository,
		};
		if (group) {
			group.estimates.push(record);
			await this.groups.save(group);
		} else {
			progress.productivity = { ...productivity, estimates: [...productivity.estimates, record] };
			await this.deps.taskStore.saveProgress(jiraKey, progress);
		}
		await this.deps.taskStore.appendLog(
			jiraKey,
			'productivity.log',
			`${record.kind} ${record.role} estimate${group ? ` for group ${group.id}` : ''}: without AI ${record.withoutAiHours}h, with AI ${record.withAiHours}h, confidence ${record.confidence}`
		);
		return {
			jiraKey,
			...(group && { group: group.id }),
			estimate: record,
			estimatedSavingHours: round(record.withoutAiHours - record.withAiHours),
			...(record.beforeImplementation
				? {}
				: { warning: 'Recorded after implementation started; this task will not count toward saving rates.' }),
		};
	}

	/** Moves this task's own estimates onto its group; an estimate the group already has is dropped, not doubled. */
	async moveEstimatesToGroup(jiraKey: string, groupId: string) {
		const { progress } = await this.load(jiraKey);
		const group = await this.groups.require(groupId);
		const own = progress.productivity?.estimates ?? [];
		const warnings: string[] = [];
		let moved = 0;
		for (const role of ESTIMATE_ROLES) {
			const records = own.filter((item) => item.role === role);
			if (records.length === 0) continue;
			const existing = group.estimates.find((item) => item.role === role && item.kind === 'original');
			if (existing) {
				warnings.push(
					`The ${role} estimate recorded in ${this.local.repository} was dropped: group ${groupId} already has one${existing.recordedIn ? ` from ${existing.recordedIn}` : ''}, and the ticket is estimated once.`
				);
				continue;
			}
			group.estimates.push(
				...records.map((item) => ({ ...item, recordedIn: item.recordedIn ?? this.local.repository }))
			);
			moved += records.length;
		}
		if (own.length > 0) {
			await this.groups.save(group);
			await this.deps.taskStore.saveProgress(jiraKey, {
				...progress,
				productivity: { ...progress.productivity!, estimates: [] },
			});
		}
		return { moved, warnings };
	}

	async close(jiraKey: string, input: CloseInput) {
		const { progress } = await this.load(jiraKey);
		if (input.hours !== null) assertHours('--actual', input.hours);
		if (input.agentMinutes !== undefined && (!Number.isFinite(input.agentMinutes) || input.agentMinutes < 0)) {
			throw new AppError('PLAN_INVALID', '--agent-minutes must be a non-negative number.');
		}
		if (input.varianceReasons.includes('other') && !input.note?.trim()) {
			throw new AppError('PLAN_INVALID', 'Variance reason `other` needs --note.');
		}
		const productivity = progress.productivity ?? { estimates: [], actuals: [] };
		const group = progress.group ? await this.groups.require(progress.group) : null;
		const latest = (group ? group.estimates : productivity.estimates)
			.filter((item) => item.role === input.role)
			.at(-1);
		// For a grouped ticket the estimate covers every repository, so compare once all of them report hours.
		const total =
			input.hours === null ? null : group ? await this.groupTotal(group, input.role, input.hours) : input.hours;
		if (latest && total !== null && input.varianceReasons.length === 0) {
			const gap = Math.abs(total - latest.withAiHours);
			if (gap > Math.max(1, latest.withAiHours * VARIANCE_TOLERANCE)) {
				throw new AppError(
					'PLAN_INVALID',
					`Actual ${total}h${group ? ' across the group' : ''} differs from the AI-assisted estimate ${latest.withAiHours}h by more than ${VARIANCE_TOLERANCE * 100}%. Add --variance <reason> (${VARIANCE_REASONS.join(', ')}).`
				);
			}
		}
		const actual: ActualRecord = {
			role: input.role,
			hours: input.hours,
			varianceReasons: [...new Set(input.varianceReasons)],
			...(input.note?.trim() ? { note: input.note.trim() } : {}),
			at: new Date().toISOString(),
		};
		progress.productivity = {
			...productivity,
			actuals: [...productivity.actuals.filter((item) => item.role !== input.role), actual],
			skillsUsed: [...new Set([...(productivity.skillsUsed ?? []), ...input.skills.map((skill) => skill.trim())])]
				.filter(Boolean)
				.sort(),
			...(input.usageMode ? { usageMode: input.usageMode } : {}),
			...(input.agentMinutes !== undefined ? { declaredAgentMinutes: input.agentMinutes } : {}),
			closedAt: actual.at,
		};
		await this.deps.taskStore.saveProgress(jiraKey, progress);
		await this.deps.taskStore.appendLog(
			jiraKey,
			'productivity.log',
			`${input.role} actual: ${input.hours ?? 'N/A'}h; variance: ${actual.varianceReasons.join(', ') || 'none'}`
		);
		return this.report(jiraKey);
	}

	/** Sum of every member's hours for a role with this repository's new value, or null until all have reported. */
	private async groupTotal(group: TaskGroup, role: EstimateRole, ownHours: number): Promise<number | null> {
		let total = 0;
		for (const member of group.members) {
			if (path.resolve(member.root) === path.resolve(this.deps.rootDir)) {
				total += ownHours;
				continue;
			}
			const progress = await new FileTaskStore(member.stateDir).loadProgress(group.jiraKey);
			const actual = progress?.productivity?.actuals.find((item) => item.role === role);
			if (!hasHours(actual)) return null;
			total += actual.hours;
		}
		return round(total);
	}

	private async agentExecution(
		source: TaskSource,
		jiraKey: string,
		progress: ProgressState
	): Promise<ProductivityRecord['agentExecution']> {
		const attempts = path.join(source.stateRoot, 'tasks', jiraKey, 'attempts');
		let hours = 0;
		let recorded = 0;
		for (const id of (await fs.pathExists(attempts)) ? await fs.readdir(attempts) : []) {
			const dispatchFile = path.join(attempts, id, 'dispatch.json');
			if (!(await fs.pathExists(dispatchFile))) continue;
			const dispatch = (await fs.readJson(dispatchFile)) as { dispatchedAt?: string };
			const receipt = path.join(attempts, id, 'receipt.json');
			const cancelled = path.join(attempts, id, 'cancelled.json');
			const end = (await fs.pathExists(receipt))
				? ((await fs.readJson(receipt)) as { acceptedAt: string }).acceptedAt
				: (await fs.pathExists(cancelled))
					? ((await fs.readJson(cancelled)) as { stoppedAt: string }).stoppedAt
					: undefined;
			if (!dispatch.dispatchedAt || !end) continue;
			hours += hoursBetween(dispatch.dispatchedAt, end);
			recorded += 1;
		}
		if (recorded > 0) return { hours: round(hours), source: 'recorded' };
		const declared = progress.productivity?.declaredAgentMinutes;
		return declared !== undefined
			? { hours: round(declared / 60), source: 'declared' }
			: { hours: null, source: 'none' };
	}

	private async branchReviews(source: TaskSource, jiraKey: string) {
		const attempts = path.join(source.stateRoot, 'tasks', jiraKey, 'attempts');
		if (!(await fs.pathExists(attempts))) return null;
		let rounds = 0;
		let failed = 0;
		for (const id of await fs.readdir(attempts)) {
			const receipt = path.join(attempts, id, 'receipt.json');
			if (!(await fs.pathExists(receipt))) continue;
			const { result } = (await fs.readJson(receipt)) as { result: { role: string; verdict: string } };
			if (result.role !== 'branch-review') continue;
			rounds += 1;
			if (result.verdict !== 'pass') failed += 1;
		}
		return { rounds, failed };
	}

	/** One repository's record. For a grouped task the estimate fields stay empty: they belong to the group record. */
	private async buildTask(source: TaskSource, jiraKey: string): Promise<ProductivityRecord> {
		const progress = await source.store.loadProgress(jiraKey);
		if (!progress)
			throw new AppError('STATE_CORRUPTED', `Progress not found for ${jiraKey} in ${source.repository}`);
		const plan = await source.store.loadPlan(jiraKey);
		const productivity = progress.productivity ?? { estimates: [], actuals: [] };
		const asOf = productivity.closedAt ?? new Date().toISOString();
		const history = progress.statusHistory ?? [];

		const elapsed = new Map<TaskStatus, number>();
		for (const [index, change] of history.entries()) {
			const end = history[index + 1]?.at ?? asOf;
			// A failed task stays in the phase it failed in.
			const status = change.status === 'failed' ? (history[index - 1]?.status ?? 'coding') : change.status;
			elapsed.set(status, (elapsed.get(status) ?? 0) + hoursBetween(change.at, end));
		}
		const phases = PHASES.map(({ phase, statuses }) => ({
			phase,
			elapsedHours: round(statuses.reduce((sum, status) => sum + (elapsed.get(status) ?? 0), 0)),
			repository: source.repository,
		}));

		const estimates = progress.group ? [] : productivity.estimates;
		const roles = rolesIn(estimates, productivity.actuals).map((role) =>
			roleSummary(role, estimates, productivity.actuals.find((item) => item.role === role) ?? null)
		);
		const estimated = roles.filter((role) => role.latest);
		const complete = estimated.length > 0 && estimated.every((role) => hasHours(role.actual));
		const anyData = estimates.length > 0 || productivity.actuals.length > 0;
		const dataCompleteness: DataCompleteness = complete ? 'complete' : anyData ? 'partial' : 'missing';

		const steps = plan?.steps ?? [];
		const count = (origin: string) => steps.filter((step) => step.origin === origin).length;
		const reviews = await this.branchReviews(source, jiraKey);
		return {
			jiraKey,
			repository: source.repository,
			asOf,
			closed: Boolean(productivity.closedAt),
			status: progress.status,
			dataCompleteness,
			eligibleForSavingRate:
				dataCompleteness === 'complete' && estimated.every((role) => role.original?.beforeImplementation),
			aiUsageMode: productivity.usageMode ?? 'agent-led',
			skillsUsed: [...new Set(['vibe-workflow', ...(productivity.skillsUsed ?? [])])].sort(),
			roles,
			phases,
			agentExecution: await this.agentExecution(source, jiraKey, progress),
			rework: {
				followUpSteps: count('fix'),
				tweaks: count('tweak'),
				scopeExtensions: count('extend'),
				externalCommits: count('sync'),
				planReviewRounds: history.filter((change) => change.status === 'reviewing').length,
				failedVerifications: history.filter(
					(change, index) => change.status === 'failed' && history[index - 1]?.status === 'verifying'
				).length,
				branchReviewRounds: reviews?.rounds ?? null,
				failedBranchReviews: reviews?.failed ?? null,
			},
			...(progress.group && {
				group: {
					id: progress.group,
					members: [
						{
							repository: source.repository,
							status: progress.status,
							closed: Boolean(productivity.closedAt),
							actuals: productivity.actuals,
						},
					],
				},
			}),
			warnings: [],
			notes: progress.group ? [...NOTES, GROUP_NOTE] : NOTES,
		};
	}

	async build(jiraKey: string): Promise<ProductivityRecord> {
		return this.buildTask(this.local, jiraKey);
	}

	/** One record for the whole ticket: the group's estimate against the sum of every repository's hours. */
	async buildGroup(groupId: string): Promise<ProductivityRecord> {
		const group = await this.groups.require(groupId);
		const members: Array<{ repository: string; record: ProductivityRecord | null; actuals: ActualRecord[] }> = [];
		for (const member of group.members) {
			const store = new FileTaskStore(member.stateDir);
			const progress = await store.loadProgress(group.jiraKey);
			members.push({
				repository: member.repository,
				record: progress
					? await this.buildTask(
							{ store, stateRoot: member.stateDir, repository: member.repository },
							group.jiraKey
						)
					: null,
				actuals: progress?.productivity?.actuals ?? [],
			});
		}
		const records = members.flatMap((member) => (member.record ? [member.record] : []));
		const warnings = members
			.filter((member) => !member.record)
			.map((member) => `${member.repository} has no task state for ${group.jiraKey}.`);

		const allActuals = members.flatMap((member) => member.actuals);
		const roles = rolesIn(group.estimates, allActuals).map((role) => {
			const perMember = members.map((member) => member.actuals.find((item) => item.role === role));
			const reported = perMember.filter(hasHours);
			const actual: ActualRecord | null =
				reported.length === 0
					? null
					: {
							role,
							// The sum only stands for the ticket once every repository has reported hours.
							hours:
								reported.length === members.length
									? round(reported.reduce((sum, item) => sum + item.hours, 0))
									: null,
							varianceReasons: [...new Set(perMember.flatMap((item) => item?.varianceReasons ?? []))],
							...(perMember.some((item) => item?.note) && {
								note: perMember.flatMap((item) => (item?.note ? [item.note] : [])).join(' | '),
							}),
							at: perMember
								.map((item) => item?.at ?? '')
								.sort()
								.at(-1)!,
						};
			return roleSummary(role, group.estimates, actual);
		});
		const estimated = roles.filter((role) => role.latest);
		const complete = estimated.length > 0 && estimated.every((role) => hasHours(role.actual));
		const anyData = group.estimates.length > 0 || allActuals.length > 0;
		const dataCompleteness: DataCompleteness = complete ? 'complete' : anyData ? 'partial' : 'missing';
		if (!complete && estimated.length > 0) {
			const waiting = members
				.filter(
					(member) =>
						!estimated.every((role) => hasHours(member.actuals.find((item) => item.role === role.role)))
				)
				.map((member) => member.repository);
			if (waiting.length > 0) warnings.push(`Waiting for actual hours from: ${waiting.join(', ')}.`);
		}

		const sum = (pick: (record: ProductivityRecord) => number) =>
			records.reduce((total, record) => total + pick(record), 0);
		const optionalSum = (pick: (record: ProductivityRecord) => number | null) => {
			const values = records.map(pick).filter((value): value is number => value !== null);
			return values.length > 0 ? values.reduce((total, value) => total + value, 0) : null;
		};
		const agentSources = new Set(records.map((record) => record.agentExecution.source));
		const agentHours = optionalSum((record) => record.agentExecution.hours);
		const modes = [...new Set(records.map((record) => record.aiUsageMode))];
		const statuses = records.map((record) => record.status);
		return {
			jiraKey: group.jiraKey,
			repository: group.members.map((member) => member.repository).join('+'),
			asOf:
				records
					.map((record) => record.asOf)
					.sort()
					.at(-1) ?? new Date().toISOString(),
			closed: records.length === group.members.length && records.every((record) => record.closed),
			status: STATUS_ORDER.find((status) => statuses.includes(status)) ?? 'initialized',
			dataCompleteness,
			eligibleForSavingRate:
				dataCompleteness === 'complete' && estimated.every((role) => role.original?.beforeImplementation),
			aiUsageMode: modes.length === 1 ? modes[0]! : 'agent-led',
			skillsUsed: [...new Set(records.flatMap((record) => record.skillsUsed))].sort(),
			roles,
			phases: records.flatMap((record) => record.phases),
			agentExecution: {
				hours: agentHours === null ? null : round(agentHours),
				source: agentSources.has('recorded') ? 'recorded' : agentSources.has('declared') ? 'declared' : 'none',
			},
			rework: {
				followUpSteps: sum((record) => record.rework.followUpSteps),
				tweaks: sum((record) => record.rework.tweaks),
				scopeExtensions: sum((record) => record.rework.scopeExtensions),
				externalCommits: sum((record) => record.rework.externalCommits),
				planReviewRounds: sum((record) => record.rework.planReviewRounds),
				failedVerifications: sum((record) => record.rework.failedVerifications),
				branchReviewRounds: optionalSum((record) => record.rework.branchReviewRounds),
				failedBranchReviews: optionalSum((record) => record.rework.failedBranchReviews),
			},
			group: {
				id: group.id,
				members: members.map((member) => ({
					repository: member.repository,
					status: member.record?.status ?? 'missing',
					closed: member.record?.closed ?? false,
					actuals: member.actuals,
				})),
			},
			warnings,
			notes: [...NOTES, GROUP_NOTE],
		};
	}

	/**
	 * Writes `productivity-record.json` and `.csv` into the task's reports directory. A grouped task gets
	 * the ticket-level group record, which is also written to the group's directory.
	 */
	async report(jiraKey: string) {
		const { progress } = await this.load(jiraKey);
		const record = progress.group ? await this.buildGroup(progress.group) : await this.build(jiraKey);
		const json = `${JSON.stringify(record, null, 2)}\n`;
		const csv = toCsv([record]);
		const jsonPath = await this.deps.taskStore.writeReport(jiraKey, 'productivity-record.json', json);
		const csvPath = await this.deps.taskStore.writeReport(jiraKey, 'productivity-record.csv', csv);
		if (progress.group) {
			const dir = this.groups.dir(progress.group);
			await fs.ensureDir(dir);
			await fs.writeFile(path.join(dir, 'productivity-record.json'), json, 'utf8');
			await fs.writeFile(path.join(dir, 'productivity-record.csv'), csv, 'utf8');
		}
		return { jiraKey, ...(progress.group && { group: progress.group }), jsonPath, csvPath, record };
	}

	/** Other workspaces that hold a task for the same ticket outside any group. */
	private async ungroupedElsewhere(jiraKey: string): Promise<string[]> {
		const workspaces = path.dirname(this.deps.stateRoot);
		const found: string[] = [];
		for (const name of (await fs.pathExists(workspaces)) ? await fs.readdir(workspaces) : []) {
			const dir = path.join(workspaces, name);
			if (path.resolve(dir) === path.resolve(this.deps.stateRoot)) continue;
			const progress = await new FileTaskStore(dir).loadProgress(jiraKey).catch(() => null);
			if (progress && !progress.group && progress.status !== 'aborted') found.push(name);
		}
		return found;
	}

	/** Combines every task in this workspace into one CSV and JSON file; a grouped ticket appears once. */
	async reportAll() {
		const tasksDir = path.join(this.deps.stateRoot, 'tasks');
		const records: ProductivityRecord[] = [];
		const seenGroups = new Set<string>();
		for (const key of (await fs.pathExists(tasksDir)) ? (await fs.readdir(tasksDir)).sort() : []) {
			const progress = await this.deps.taskStore.loadProgress(key);
			if (!progress) continue;
			if (progress.group) {
				if (seenGroups.has(progress.group)) continue;
				seenGroups.add(progress.group);
				records.push(await this.buildGroup(progress.group));
				continue;
			}
			const record = await this.build(key);
			const elsewhere = await this.ungroupedElsewhere(key);
			if (elsewhere.length > 0) {
				record.warnings.push(
					`${key} is also started in ${elsewhere.join(', ')} without a group, so its estimate may be counted more than once. Run vibe group ${key} --join <id> in each repository.`
				);
			}
			records.push(record);
		}
		const dir = path.join(this.deps.stateRoot, 'reports');
		await fs.ensureDir(dir);
		const csvPath = path.join(dir, 'productivity-records.csv');
		const jsonPath = path.join(dir, 'productivity-records.json');
		await fs.writeFile(csvPath, toCsv(records), 'utf8');
		await fs.writeFile(jsonPath, `${JSON.stringify(records, null, 2)}\n`, 'utf8');
		const byCompleteness = (value: DataCompleteness) =>
			records.filter((record) => record.dataCompleteness === value).length;
		return {
			tasks: records.length,
			complete: byCompleteness('complete'),
			partial: byCompleteness('partial'),
			missing: byCompleteness('missing'),
			eligibleForSavingRate: records.filter((record) => record.eligibleForSavingRate).length,
			duplicateEstimateRisk: records.filter((record) =>
				record.warnings.some((item) => item.includes('without a group'))
			).length,
			csvPath,
			jsonPath,
		};
	}
}
