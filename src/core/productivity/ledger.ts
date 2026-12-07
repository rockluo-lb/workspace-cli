import fs from 'fs-extra';
import path from 'node:path';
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
const IMPLEMENTATION_STATUSES: TaskStatus[] = ['coding', 'code_review', 'verifying', 'pr_ready'];
/** Above this gap between actual and AI-assisted estimate, a variance reason is required. */
const VARIANCE_TOLERANCE = 0.2;

const NOTES = [
	'Phase elapsed hours are wall-clock time between status changes, not human working hours.',
	'Estimated saving comes from the engineer’s two estimates. It is not an observed or verified saving and must not be reported as ROI.',
	'Agent execution time is recorded separately and never counted as human hours.',
	'Tasks whose data is partial or missing are excluded from team saving rates.',
];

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
	phases: Array<{ phase: string; elapsedHours: number }>;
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
	notes: string[];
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
		]);
	}
	return rows.map((row) => row.map(csvCell));
}

export function toCsv(records: ProductivityRecord[]): string {
	const lines = [CSV_HEADER.map(csvCell), ...records.flatMap(recordToCsvRows)];
	return `${lines.map((line) => line.join(',')).join('\n')}\n`;
}

/**
 * Per-task productivity record aligned with the engineering framework: engineer estimates,
 * reported actual hours, variance reasons, phase timing, agent time and rework signals.
 */
export class ProductivityLedger {
	constructor(private readonly deps: WorkflowOrchestratorDeps) {}

	private taskDir(jiraKey: string): string {
		return path.join(this.deps.stateRoot, 'tasks', jiraKey);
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
		const productivity = progress.productivity ?? { estimates: [], actuals: [] };
		const original = productivity.estimates.find((item) => item.role === input.role && item.kind === 'original');
		if (original && !input.revise) {
			throw new AppError(
				'PLAN_INVALID',
				`The original ${input.role} estimate is kept as recorded. Record a change with --revise --reason <why>.`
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
		};
		progress.productivity = { ...productivity, estimates: [...productivity.estimates, record] };
		await this.deps.taskStore.saveProgress(jiraKey, progress);
		await this.deps.taskStore.appendLog(
			jiraKey,
			'productivity.log',
			`${record.kind} ${record.role} estimate: without AI ${record.withoutAiHours}h, with AI ${record.withAiHours}h, confidence ${record.confidence}`
		);
		return {
			jiraKey,
			estimate: record,
			estimatedSavingHours: round(record.withoutAiHours - record.withAiHours),
			...(record.beforeImplementation
				? {}
				: { warning: 'Recorded after implementation started; this task will not count toward saving rates.' }),
		};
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
		const latest = productivity.estimates.filter((item) => item.role === input.role).at(-1);
		if (latest && input.hours !== null && input.varianceReasons.length === 0) {
			const gap = Math.abs(input.hours - latest.withAiHours);
			if (gap > Math.max(1, latest.withAiHours * VARIANCE_TOLERANCE)) {
				throw new AppError(
					'PLAN_INVALID',
					`Actual ${input.hours}h differs from the AI-assisted estimate ${latest.withAiHours}h by more than ${VARIANCE_TOLERANCE * 100}%. Add --variance <reason> (${VARIANCE_REASONS.join(', ')}).`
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

	private async agentExecution(
		jiraKey: string,
		progress: ProgressState
	): Promise<ProductivityRecord['agentExecution']> {
		const attempts = path.join(this.taskDir(jiraKey), 'attempts');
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

	private async branchReviews(jiraKey: string): Promise<{ rounds: number; failed: number } | null> {
		const attempts = path.join(this.taskDir(jiraKey), 'attempts');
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

	async build(jiraKey: string): Promise<ProductivityRecord> {
		const { progress, plan } = await this.load(jiraKey);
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
		}));

		const roles = ESTIMATE_ROLES.filter(
			(role) =>
				role === 'dev' ||
				productivity.estimates.some((item) => item.role === role) ||
				productivity.actuals.some((item) => item.role === role)
		).map((role) => {
			const estimates = productivity.estimates.filter((item) => item.role === role);
			const original = estimates.find((item) => item.kind === 'original') ?? null;
			const latest = estimates.at(-1) ?? null;
			const actual = productivity.actuals.find((item) => item.role === role) ?? null;
			return {
				role,
				original,
				latest,
				revisions: estimates.filter((item) => item.kind === 'revised').length,
				actual,
				estimatedSavingHours: latest ? round(latest.withoutAiHours - latest.withAiHours) : null,
				varianceVsAiEstimateHours:
					latest && actual?.hours !== null && actual?.hours !== undefined
						? round(actual.hours - latest.withAiHours)
						: null,
			};
		});
		const estimated = roles.filter((role) => role.latest);
		const complete =
			estimated.length > 0 &&
			estimated.every((role) => role.actual?.hours !== null && role.actual?.hours !== undefined);
		const anyData = productivity.estimates.length > 0 || productivity.actuals.length > 0;
		const dataCompleteness: DataCompleteness = complete ? 'complete' : anyData ? 'partial' : 'missing';

		const steps = plan?.steps ?? [];
		const count = (origin: string) => steps.filter((step) => step.origin === origin).length;
		const reviews = await this.branchReviews(jiraKey);
		return {
			jiraKey,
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
			agentExecution: await this.agentExecution(jiraKey, progress),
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
			notes: NOTES,
		};
	}

	/** Writes `productivity-record.json` and `.csv` into the task's reports directory. */
	async report(jiraKey: string) {
		const record = await this.build(jiraKey);
		const jsonPath = await this.deps.taskStore.writeReport(
			jiraKey,
			'productivity-record.json',
			`${JSON.stringify(record, null, 2)}\n`
		);
		const csvPath = await this.deps.taskStore.writeReport(jiraKey, 'productivity-record.csv', toCsv([record]));
		return { jiraKey, jsonPath, csvPath, record };
	}

	/** Combines every task in this workspace into one CSV and JSON file for team reporting. */
	async reportAll() {
		const tasksDir = path.join(this.deps.stateRoot, 'tasks');
		const records: ProductivityRecord[] = [];
		for (const key of (await fs.pathExists(tasksDir)) ? (await fs.readdir(tasksDir)).sort() : []) {
			if (!(await fs.pathExists(path.join(tasksDir, key, 'progress.json')))) continue;
			records.push(await this.build(key));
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
			csvPath,
			jsonPath,
		};
	}
}
