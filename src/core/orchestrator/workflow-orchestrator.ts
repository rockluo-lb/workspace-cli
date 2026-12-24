import { TaskGroupStore } from '../group/task-group.js';
import { listLessons, setLessonStatus } from '../memory/backend.js';
import { PortableWorkflow } from '../portable/workflow.js';
import { ProductivityLedger } from '../productivity/ledger.js';
import type {
	AbortTaskResult,
	AddStepOptions,
	AdoptTaskResult,
	BriefOptions,
	BriefResult,
	CodeReviewResult,
	CommitStepResult,
	ContextOptions,
	ContextResult,
	ExecuteStepResult,
	ExecutionPlan,
	ExecutionPlanDraft,
	FixStepResult,
	GroupResult,
	HandoffResult,
	LearnResult,
	LessonRecord,
	PlanAmendment,
	PlanResult,
	ProgressState,
	PRResult,
	ResumeResult,
	ReviewResult,
	ScopeStepResult,
	StartTaskOptions,
	StartTaskResult,
	StepType,
	SyncResult,
	TweakResult,
	VerifyResult,
	WorkflowOrchestrator,
	WorkflowOrchestratorDeps,
} from '../shared/types.js';
import { syncTask, tweakTask } from './branch-changes.js';
import { preparePR, verifyTask } from './delivery.js';
import { joinGroup, syncGroup } from './group-workflow.js';
import { finishLocalFix } from './local-fix.js';
import { amendPlan, generatePlan, reviewPlan } from './plan-workflow.js';
import { addFixStep, addStepScope } from './scope-changes.js';
import { commitStep } from './step-commit.js';
import { executeStep, requireLegacyCodeReview, reviewCode } from './step-execution.js';
import { buildContext } from './task-context.js';
import { buildBrief, learnTask, recordHandoff, retroTask } from './task-memory.js';
import { abortTask, adoptTask, resumeFromState, resumeTask } from './task-recovery.js';
import { selectBase, startTask } from './task-start.js';
import type { WorkflowServices } from './workflow-services.js';

export class DefaultWorkflowOrchestrator implements WorkflowOrchestrator {
	readonly portable: PortableWorkflow;
	readonly productivity: ProductivityLedger;
	readonly groups = new TaskGroupStore();
	private readonly services: WorkflowServices;

	constructor(deps: WorkflowOrchestratorDeps) {
		this.portable = new PortableWorkflow(deps);
		this.productivity = new ProductivityLedger(deps, this.groups);
		this.services = { deps, portable: this.portable, groups: this.groups, productivity: this.productivity };
	}

	selectBase(key: string, base: string) {
		return selectBase(this.services, key, base);
	}
	startTask(jiraKey: string, options?: StartTaskOptions): Promise<StartTaskResult> {
		return startTask(this.services, jiraKey, options);
	}

	buildContext(jiraKey: string, options?: ContextOptions): Promise<ContextResult> {
		return buildContext(this.services, jiraKey, options);
	}

	generatePlan(jiraKey: string, options?: { draft?: ExecutionPlanDraft }): Promise<PlanResult> {
		return generatePlan(this.services, jiraKey, options);
	}

	amendPlan(jiraKey: string, input: PlanAmendment): Promise<PlanResult> {
		return amendPlan(this.services, jiraKey, input);
	}

	joinGroup(jiraKey: string, groupId: string): Promise<GroupResult> {
		return joinGroup(this.services, jiraKey, groupId);
	}

	syncGroup(jiraKey: string): Promise<GroupResult> {
		return syncGroup(this.services, jiraKey);
	}

	reviewPlan(jiraKey: string): Promise<ReviewResult> {
		return reviewPlan(this.services, jiraKey);
	}

	executeStep(jiraKey: string, stepId: number, options?: { dryRun?: boolean }): Promise<ExecuteStepResult> {
		return executeStep(this.services, jiraKey, stepId, options);
	}

	requireLegacyCodeReview(key: string) {
		return requireLegacyCodeReview(this.services, key);
	}

	reviewCode(jiraKey: string, stepId: number): Promise<CodeReviewResult> {
		return reviewCode(this.services, jiraKey, stepId);
	}

	commitStep(jiraKey: string, stepId: number): Promise<CommitStepResult> {
		return commitStep(this.services, jiraKey, stepId);
	}

	verifyTask(jiraKey: string, resumeChecks?: boolean): Promise<VerifyResult> {
		return verifyTask(this.services, jiraKey, resumeChecks);
	}

	preparePR(jiraKey: string): Promise<PRResult> {
		return preparePR(this.services, jiraKey);
	}

	resumeTask(jiraKey: string, readReceipts?: ReturnType<PortableWorkflow['receiptReader']>): Promise<ResumeResult> {
		return resumeTask(this.services, jiraKey, readReceipts);
	}

	resumeFromState(progress: ProgressState, plan: ExecutionPlan | null) {
		return resumeFromState(this.services, progress, plan);
	}

	abortTask(jiraKey: string): Promise<AbortTaskResult> {
		return abortTask(this.services, jiraKey);
	}

	addStepScope(
		jiraKey: string,
		stepId: number,
		files: string[],
		verifyCommands?: string[],
		options?: { fromDiff?: boolean }
	): Promise<ScopeStepResult> {
		return addStepScope(this.services, jiraKey, stepId, files, verifyCommands, options);
	}

	startFix(key: string, message: string, files: string[], options: AddStepOptions) {
		return addFixStep(this.services, key, message, files, options, true);
	}
	finishFix(key: string, id: string, note: string) {
		return finishLocalFix(this.services, key, id, note);
	}
	addFixStep(jiraKey: string, message: string, files: string[], options?: AddStepOptions): Promise<FixStepResult> {
		return addFixStep(this.services, jiraKey, message, files, options);
	}

	tweakTask(jiraKey: string, message: string, options?: { type?: StepType }): Promise<TweakResult> {
		return tweakTask(this.services, jiraKey, message, options);
	}

	syncTask(jiraKey: string): Promise<SyncResult> {
		return syncTask(this.services, jiraKey);
	}

	adoptTask(jiraKey: string): Promise<AdoptTaskResult> {
		return adoptTask(this.services, jiraKey);
	}

	buildBrief(jiraKey: string, options: BriefOptions): Promise<BriefResult> {
		return buildBrief(this.services, jiraKey, options);
	}

	recordHandoff(jiraKey: string, stepId: number, text: string): Promise<HandoffResult> {
		return recordHandoff(this.services, jiraKey, stepId, text);
	}

	retroTask(jiraKey: string) {
		return retroTask(this.services, jiraKey);
	}

	learnTask(jiraKey: string, options?: { retro?: boolean }): Promise<LearnResult> {
		return learnTask(this.services, jiraKey, options);
	}

	listLessons(): Promise<LessonRecord[]> {
		return listLessons(this.services.deps.rootDir);
	}

	setLessonStatus(id: string, status: 'approved' | 'rejected'): Promise<LessonRecord> {
		return setLessonStatus(this.services.deps.rootDir, id, status);
	}
}
