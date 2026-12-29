import type { KnowledgeMeta } from '../../contracts/knowledge.js';
import type { DecisionRequest, DecisionState } from '../approval/decision.js';
import type { EvidenceKind, TaskSpec } from '../contracts/task-spec.js';
import type { Recall } from '../memory/retrieval.js';
import type { Snapshot } from '../portable/artifacts.js';
import type { Classification, Profile, Signal } from '../routing/profile.js';
export type PackageManager = 'npm' | 'pnpm' | 'yarn';
export type WorkspaceType = 'single' | 'monorepo';
export type LinkType = 'jira' | 'confluence' | 'figma' | 'prototype' | 'api-doc' | 'other';
export type LinkSource = 'description' | 'remoteLink' | 'comment' | 'manual';
export type FigmaMode = 'file' | 'design' | 'proto';
export type JiraProviderMode = 'auto' | 'atlassian-mcp' | 'atlassian-plugin';
export type FigmaProviderMode = 'figma-mcp' | 'figma-plugin';
export type GitHubProviderMode = 'github-mcp' | 'github-plugin';
export type PlanStepStatus = 'pending' | 'coded' | 'verified' | 'reviewed' | 'committed' | 'failed';
export const taskStatuses = [
	'initialized',
	'context_ready',
	'planned',
	'reviewing',
	'plan_approved',
	'coding',
	'code_review',
	'verifying',
	'pr_ready',
	'aborted',
	'failed',
] as const;
export type TaskStatus = (typeof taskStatuses)[number];
export type AppErrorCode =
	| 'INVALID_JIRA_KEY'
	| 'JIRA_FETCH_FAILED'
	| 'GIT_DIRTY_WORKTREE'
	| 'BRANCH_ALREADY_EXISTS'
	| 'PLAN_NOT_FOUND'
	| 'STEP_NOT_FOUND'
	| 'STEP_ALREADY_COMMITTED'
	| 'VERIFY_FAILED'
	| 'DIFF_OUT_OF_SCOPE'
	| 'STATE_CORRUPTED'
	| 'PLAN_NOT_APPROVED'
	| 'CODE_REVIEW_NOT_PASSED'
	| 'CAPABILITY_UNAVAILABLE'
	| 'TARGET_NOT_CONFIRMED'
	| 'STEPS_NOT_COMMITTED'
	| 'TASK_NOT_INITIALIZED'
	| 'TASK_NOT_VERIFIED'
	| 'PLAN_INVALID'
	| 'STEP_NOT_CHECKED'
	| 'COMMIT_TREE_CHANGED'
	| 'CHECKS_OUTDATED'
	| 'DISPATCH_MISMATCH'
	| 'INVALID_RESULT'
	| 'DECISION_EXPIRED'
	| 'INVALID_ISSUE_INPUT'
	| 'BASE_BRANCH_CHANGED'
	| 'BASE_NOT_FOUND'
	| 'GROUP_CONFLICT'
	| 'STATE_ROOT_INVALID';

export interface ExternalLink {
	type: LinkType;
	url: string;
	source: LinkSource;
	title?: string;
	metadata?: Record<string, string>;
}

export interface IssueCommentContext {
	id: string;
	body: string;
	author?: string;
	createdAt?: string;
}

export interface ConfluencePageContext {
	url: string;
	title?: string;
	excerpt: string;
}

export interface JiraIssueContext {
	key: string;
	summary: string;
	description?: string;
	acceptanceCriteria: string[];
	labels: string[];
	issueType?: string;
	status?: string;
	assignee?: string;
	links: ExternalLink[];
}

export interface FigmaReference {
	url: string;
	fileId?: string;
	nodeId?: string;
	mode?: FigmaMode;
}

export interface FigmaDesignContext {
	title?: string;
	fileId?: string;
	nodeId?: string;
	pageName?: string;
	nodeName?: string;
	texts: string[];
	components: string[];
	layoutHints: string[];
	previewUrl?: string;
	partial?: boolean;
}

export interface GitHubRepoContext {
	fullName: string;
	defaultBranch: string;
	languages?: string[];
	topics?: string[];
	description?: string;
}

export interface GitHubCodeSearchResult {
	path: string;
	repository: string;
	snippet: string;
}

export interface GitHubPRContext {
	number: number;
	title: string;
	url: string;
	state: string;
}

export interface PRContext {
	repositoryFullName: string;
	branchName: string;
	compareUrl?: string;
	relatedPRs: GitHubPRContext[];
}

export interface RepoApp {
	name: string;
	path: string;
}

export interface RepoPackage {
	name: string;
	path: string;
}

export interface RouteInfo {
	path: string;
	file: string;
}

export interface RepoConventions {
	cursorRules: string[];
	hasAgentsMd: boolean;
	lintTools: string[];
	tsStrict?: boolean;
	scripts: string[];
	dependencies: string[];
}

export interface RepoContext {
	repoName: string;
	packageManager: PackageManager;
	workspaceType: WorkspaceType;
	apps: RepoApp[];
	packages: RepoPackage[];
	routes: RouteInfo[];
	uiFramework?: string;
	stateManagement?: string[];
	apiPattern?: string;
	testTools: string[];
	conventions?: RepoConventions;
	partial?: boolean;
}

export interface AcceptanceCriterion {
	verificationMethods?: EvidenceKind[];
	id: string;
	text: string;
}

export interface AcceptanceMapping extends AcceptanceCriterion {
	stepIds: number[];
	activeRequirements?: Array<Pick<RequirementRevision, 'id' | 'decision' | 'source'>>;
	sharedImpactIds?: string[];
}

interface PlanTraceLink {
	id: string;
	acceptanceIds: string[];
	stepIds: number[];
}

export interface RequirementRevision extends PlanTraceLink {
	decision: string;
	rationale: string;
	source: string;
	supersedes?: string;
}

export interface SharedImpact extends PlanTraceLink {
	interface: string;
	owner: string;
	affectedCallers: string[];
	compatibility: string;
	checks: string[];
	rollback: string;
}

export interface PlanTraceMetadata {
	requirementRevisions?: RequirementRevision[];
	sharedImpacts?: SharedImpact[];
}

export interface AcceptanceEvidence {
	kind?: EvidenceKind;
	reference: string;
	observation: string;
}

export interface AcceptanceOutcome {
	id: string;
	status: 'covered' | 'passed' | 'failed' | 'blocked' | 'not-covered';
	evidence?: AcceptanceEvidence[];
	reason?: string;
}

export interface PlanStep {
	reviewSource?: { attemptId: string; findingIds: string[] };
	todoId?: string;
	todoToken?: string;
	dev?: string;
	id: number;
	title: string;
	description: string;
	rationale?: string;
	acceptanceIds?: string[];
	expectedFiles: string[];
	verifyCommands: string[];
	commitMessage: string;
	status: PlanStepStatus;
	/** How the step entered the plan; follow-up origins feed the rework metrics. */
	origin?: 'plan' | 'fix' | 'extend' | 'tweak' | 'sync';
}

export type DecisionSource = 'user' | 'lead';

export interface PlanDecision {
	question: string;
	answer: string;
	source?: DecisionSource;
}

export interface ExecutionPlan extends PlanTraceMetadata {
	spec?: TaskSpec;
	/** Digests of applied amendment requests, used to retry interrupted writes without appending twice. */
	appliedAmendments?: string[];
	jiraKey: string;
	branch: string;
	summary: string;
	assumptions: string[];
	risks: string[];
	decisions?: PlanDecision[];
	acceptanceCriteria?: AcceptanceCriterion[];
	steps: PlanStep[];
}

export interface ExecutionPlanDraft extends PlanTraceMetadata {
	infraSession?: string;
	spec?: TaskSpec;
	summary?: string;
	assumptions?: string[];
	risks?: string[];
	decisions?: PlanDecision[];
	steps: Array<Partial<PlanStep>>;
}

export interface PlanAmendment extends PlanTraceMetadata {
	steps?: ExecutionPlanDraft['steps'];
}

export interface StepExecutionDraft {
	summary: string;
	warnings: string[];
	verifyCommands?: string[];
	reportSections: string[];
}

export interface ExecuteStepInput {
	jiraKey: string;
	step: PlanStep;
	repoContext: RepoContext;
	dryRun?: boolean;
	maxFiles?: number;
	changedFiles?: string[];
}

export interface CommandResult {
	command: string;
	code: number;
	stdout: string;
	stderr: string;
}

export interface ExecuteStepResult {
	changedFiles: string[];
	summary: string;
	warnings: string[];
	verifyResults?: CommandResult[];
}

export interface DiffGuardResult {
	ok: boolean;
	warnings: string[];
	errors: string[];
	outOfScope?: string[];
}

export interface DiffStat {
	file: string;
	insertions: number;
	deletions: number;
	lines?: number;
}

export interface ProgressCommit {
	step: number;
	sha: string;
	message: string;
}

export type EstimateRole = 'dev' | 'qa';
export type EstimateConfidence = 'low' | 'medium' | 'high';
export type AiUsageMode = 'none' | 'assisted' | 'agent-led';
export type VarianceReason =
	| 'requirement-change'
	| 'technical-complexity'
	| 'legacy-code'
	| 'ai-output-quality'
	| 'integration-environment'
	| 'rework-defects'
	| 'estimation-error'
	| 'other';

/** Engineer-judged hours for one role; AI may help but never sets them. */
export interface EstimateRecord {
	role: EstimateRole;
	kind: 'original' | 'revised';
	withoutAiHours: number;
	withAiHours: number;
	confidence: EstimateConfidence;
	assumptions: string[];
	/** Why a revision was needed; required for `revised`. */
	reason?: string;
	at: string;
	/** False when the original estimate was recorded after implementation started. */
	beforeImplementation: boolean;
	/** Repository where the estimate was recorded; matters for a ticket grouped across repositories. */
	recordedIn?: string;
}

/** Human working hours as reported by the engineer; `null` when they could not say (N/A). */
export interface ActualRecord {
	role: EstimateRole;
	hours: number | null;
	varianceReasons: VarianceReason[];
	note?: string;
	at: string;
}

export interface ProductivityState {
	estimates: EstimateRecord[];
	actuals: ActualRecord[];
	usageMode?: AiUsageMode;
	skillsUsed?: string[];
	/** Declared by the lead when the host does not expose per-attempt timings. */
	declaredAgentMinutes?: number;
	closedAt?: string;
}

export interface StatusChange {
	status: TaskStatus;
	at: string;
}

interface PinnedSource {
	reference: string;
	snapshotPath: string;
	contentHash: string;
}
export interface PortableDefinitions {
	classification?: Classification;
	manifests: PinnedSource[];
	/** Older snapshots require both documents for every role. */
	documents: Array<PinnedSource & { requiredFor?: BriefRole[] }>;
	skills: Array<
		PinnedSource & {
			id?: string;
			when?: Partial<Record<Signal, boolean>> & { profile?: Profile };
			roles: BriefRole[];
			attachments?: PinnedSource[];
		}
	>;
}
export interface AcceptanceFeedback {
	request: DecisionRequest;
	runId: string;
	acceptanceId: string;
	attemptId: string;
	reason: string;
	author: string;
	at: string;
	fix?: { request: DecisionRequest; stepId?: number; fixId?: string; author: string; at: string };
}
export interface LocalFix extends Pick<
	PlanStep,
	| 'description'
	| 'expectedFiles'
	| 'verifyCommands'
	| 'commitMessage'
	| 'acceptanceIds'
	| 'todoToken'
	| 'todoId'
	| 'reviewSource'
	| 'dev'
> {
	id: string;
	afterSteps: number;
	planHash: string;
	createdAt: string;
	checks?: { command: string; code: number }[];
	note?: string;
	sha?: string;
	completedAt?: string;
}

export interface ProgressState {
	fixes?: LocalFix[];
	awaitingBase?: boolean;
	/** Stable across resume. Older tasks may only have portable.runId. */
	runId?: string;
	acceptanceFeedback?: AcceptanceFeedback[];
	human?: DecisionState;
	sensitiveRequirements?: string[];
	requirementsHash?: string;
	classification?: Classification;
	portable?: {
		runId: string;
		baseSha: string;
		leadSessionId: string;
		infraSession?: string;
		definitions?: PortableDefinitions;
	};
	/** Every task status change with its time, for phase-level elapsed time. */
	statusHistory?: StatusChange[];
	productivity?: ProductivityState;
	jiraKey: string;
	branch: string;
	currentStep?: number;
	/** Legacy runs keep only the latest successful step check. Portable runs use worker receipts. */
	checkedStep?: { stepId: number; snapshot: Snapshot };
	commits: ProgressCommit[];
	status: TaskStatus;
	lastError?: string;
	reviewIteration?: number;
	lastUncertaintyScore?: number;
	codeReviewIteration?: number;
	lastRiskScore?: number;
	targetRoot?: string;
	sourceRoot?: string;
	/** The ref the task branch was cut from when `--base` was given. */
	baseRef?: string;
	/** Remote branch the PR targets, when the base exists on the remote. */
	baseRemoteBranch?: string;
	/** Cross-repository group this task belongs to. */
	group?: string;
}

export interface VibeConfig {
	branchPattern: string;
	commitPattern: string;
	baseBranch: string;
	jira: {
		provider: JiraProviderMode;
		fallbackProvider?: Exclude<JiraProviderMode, 'auto'>;
		allowedPrefixes: string[];
	};
	figma: {
		provider: FigmaProviderMode;
		fallbackProvider?: FigmaProviderMode;
	};
	github: {
		provider: GitHubProviderMode;
		fallbackProvider?: GitHubProviderMode;
		repository?: string;
	};
	pr: {
		aiDisclosure: string;
	};
	planning: {
		minSteps: number;
		maxSteps: number;
		maxFilesPerStep: number;
	};
	verify: {
		formatCommands?: string[];
		stepCommands: string[];
		taskCommands: string[];
	};
	review: {
		uncertaintyThreshold: number;
		maxIterations: number;
	};
	codeReview: {
		riskThreshold: number;
		maxIterations: number;
		maxInsertions: number;
		maxFileLines: number;
	};
}

export interface StartTaskResult {
	awaitingBase?: boolean;
	classification?: Classification;
	jiraKey: string;
	initialBranch: string;
	baseBranch: string;
	branch: string;
	currentBranch: string;
	taskDir: string;
	warnings: string[];
	targetRoot: string;
	sourceRoot?: string;
	confirmation: string;
	group?: string;
	planningSkills?: Array<{ id: string; snapshotPath: string }>;
	/** State root after the initialization check; the CLI adds it so the first task reports what it created. */
	stateRoot?: string;
	/** Whether this run created the state root or reused an existing one. */
	stateRootStatus?: string;
}

export interface StartTaskOptions {
	profile?: Profile;
	signals?: Signal[];
	/** Branch to cut the task branch from; checked against the remote before use. */
	base?: string;
	/** Cross-repository group for one Jira ticket worked on in several repositories. */
	group?: string;
	enabledSkills?: string[];
	skillFiles?: string[];
	verifySkillFiles?: string[];
	issueFile?: string;
	leadSessionId?: string;
	sourceRoot?: string;
	confirmTarget?: boolean;
}

export interface AbortTaskResult {
	jiraKey: string;
	status: 'aborted';
	branch: string;
	commits: ProgressCommit[];
}

export interface ScopeStepResult {
	jiraKey: string;
	stepId: number;
	expectedFiles: string[];
	verifyCommands: string[];
}

export type BriefRole = 'lead' | 'coding' | 'plan-review' | 'branch-review' | 'verify';

export interface BriefOptions {
	takeover?: string;
	role: BriefRole;
	stepId?: number;
	notes?: string[];
}

export interface BriefResult {
	reviewerSessionId?: string;
	jsonPath?: string;
	attemptId?: string;
	briefHash?: string;
	resultDraftPath?: string;
	resultReportPath?: string;
	resultTemplate?: Record<string, unknown>;
	jiraKey: string;
	role: BriefRole;
	stepId?: number;
	reportPath: string;
	appliedRules: string[];
}

export type LessonKind = 'decision' | 'review' | 'finding' | 'files';
export type LessonStatus = 'pending' | 'approved' | 'rejected';

export interface LessonEvidence {
	suggestion?: string;
	jiraKey: string;
	source: string;
}

export interface LessonRecord {
	knowledge?: KnowledgeMeta;
	id: string;
	kind: LessonKind;
	text: string;
	status: LessonStatus;
	/** 'global' applies in every repo; any other value is a workspace id that limits the lesson to one repo. */
	scope: string;
	evidence: LessonEvidence[];
}

export interface HandoffResult {
	jiraKey: string;
	stepId: number;
	logPath: string;
}

export interface LearnResult {
	retroPath?: string;
	corrections: string[];
	outcomes: Record<'ACCEPT' | 'MERGE' | 'DEFER' | 'DROP', number>;
	jiraKey: string;
	created: number;
	merged: number;
	pending: LessonRecord[];
}

export type StepType = 'feat' | 'refactor' | 'fix' | 'style';

export interface AddStepOptions {
	failedAcceptance?: string;
	findingIds?: string[];
	todoId?: string;
	dev?: string;
	todoToken?: string;
	feedback?: { id: string; request: DecisionRequest; author: string };
	acceptanceIds?: string[];
	/** Commit prefix and title label of the new step; defaults to `fix`. */
	type?: StepType;
	/** Scope expansion: the task returns to `planned` and the plan must pass `vibe review` again. */
	replan?: boolean;
	description?: string;
	/** Add every file currently changed in the worktree to the scope. */
	fromDiff?: boolean;
}

export interface FixStepResult {
	jiraKey: string;
	stepId: number;
	commitMessage: string;
	expectedFiles: string[];
	nextAction: string;
}

export interface TweakResult {
	jiraKey: string;
	stepId: number;
	sha: string;
	message: string;
	files: string[];
	checks: Array<{ command: string; code: number }>;
	nextAction: string;
}

export interface SyncResult {
	jiraKey: string;
	adopted: ProgressCommit[];
	/** Recorded commits no longer in the branch history, for example after an amend or rebase. */
	missing: ProgressCommit[];
	status: TaskStatus;
	nextAction: string;
}

export interface ContextOptions {
	/** JSON file with one `{ reference, content }` material or an array of them (portable tasks). */
	materialsFile?: string;
}

export interface AdoptTaskResult {
	jiraKey: string;
	branch: string;
	status: TaskStatus;
	commits: ProgressCommit[];
	nextAction: string;
}

export interface ContextResult {
	projectGuidance?: string;
	leadMemory?: Recall & { notice: string };
	acceptanceCriteria?: AcceptanceCriterion[];
	jiraKey: string;
	reportPath: string;
	repoContext: RepoContext;
	warnings: string[];
}

export interface PlanResult {
	decision?: ResumeResult['decision'];
	jiraKey: string;
	plan: ExecutionPlan;
	reportPath: string;
	group?: { id: string; pushed: number; pulled: number };
	warnings?: string[];
}

export interface GroupResult {
	jiraKey: string;
	group: string;
	members: Array<{
		repository: string;
		root: string;
		branch: string;
		baseRef?: string;
		status: TaskStatus | 'missing';
		commits: number;
	}>;
	decisions: number;
	pushed: number;
	pulled: number;
	estimates: number;
	warnings: string[];
	nextAction: string;
}

export type OpenQuestionCategory = 'divergence' | 'scope' | 'design' | 'verification' | 'context';

export interface OpenQuestion {
	category: OpenQuestionCategory;
	prompt: string;
	relatedStepId?: number;
	weight: number;
	leadDefault?: string;
}

export interface PlanReview {
	jiraKey: string;
	uncertaintyScore: number;
	threshold: number;
	approved: boolean;
	needsDecision: boolean;
	openQuestions: OpenQuestion[];
	signals: string[];
	iteration: number;
}

export interface ReviewResult {
	jiraKey: string;
	review: PlanReview;
	reportPath: string;
	nextAction: string;
}

export type CodeReviewFindingCategory = 'over-engineering' | 'convention' | 'complexity' | 'dependency' | 'scope';

export interface CodeReviewFinding {
	category: CodeReviewFindingCategory;
	message: string;
	file?: string;
	weight: number;
}

export interface CodeReview {
	jiraKey: string;
	stepId: number;
	riskScore: number;
	threshold: number;
	passed: boolean;
	retryExhausted?: boolean;
	findings: CodeReviewFinding[];
	signals: string[];
	iteration: number;
}

export interface CodeReviewResult {
	jiraKey: string;
	stepId: number;
	review: CodeReview;
	reportPath: string;
	nextAction: string;
}

export interface CommitStepResult {
	jiraKey: string;
	stepId: number;
	sha: string;
	message: string;
	warnings?: string[];
}

export interface VerifyResult {
	reuseFallback?: string;
	reuseCandidates?: { receiptPath: string; attemptId: string; headSha: string; ids: string[]; recheckIds: string[] };
	reusedFrom?: string;
	jiraKey: string;
	reportPath: string;
	results: CommandResult[];
}

export interface PRResult {
	humanReview?: string[];
	jiraKey: string;
	reportPath: string;
	content: string;
}

export interface DevSession {
	action: 'CREATE' | 'RESUME' | 'REPLACE';
	owner: string;
	sessionId?: string;
}
export interface ResumeResult {
	questions?: string[];
	blocker?: string;
	worker?: DevSession;
	devSession?: DevSession;
	actionKind?:
		| 'base'
		| 'fix'
		| 'repair'
		| 'revise'
		| 'ask'
		| 'retry'
		| 'commit'
		| 'wait'
		| 'plan-review'
		| 'recover'
		| 'review'
		| 'coding'
		| 'branch-review'
		| 'verify'
		| 'pr'
		| 'delivery';
	decision?: { action?: 'clarify' | 'revise'; stage: string; reasons: string[]; nextAction: string };
	jiraKey: string;
	status: TaskStatus;
	nextAction: string;
	pendingSteps: number[];
}

export interface DiffGuard {
	validate(step: PlanStep, changedFiles: string[], taskFiles?: string[]): DiffGuardResult;
}

export interface PRBuildInput {
	acceptance?: AcceptanceOutcome[];
	issue: JiraIssueContext;
	links: ExternalLink[];
	plan: ExecutionPlan;
	progress: ProgressState;
	aiDisclosure: string;
	verifyResults?: Pick<CommandResult, 'code'>[];
	prContext?: PRContext;
}

export interface PRBuilder {
	build(input: PRBuildInput): Promise<string>;
}

export interface JiraProvider {
	getIssue(issueKey: string): Promise<JiraIssueContext>;
	getIssueLinks(issueKey: string): Promise<ExternalLink[]>;
	getIssueComments(issueKey: string): Promise<IssueCommentContext[]>;
	resolveConfluence(url: string): Promise<ConfluencePageContext | null>;
}

export interface FigmaProvider {
	parseUrl(url: string): Promise<FigmaReference>;
	resolveContext(ref: FigmaReference): Promise<FigmaDesignContext>;
}

export interface GitHubProvider {
	getRepositoryMeta(repositoryFullName: string): Promise<GitHubRepoContext>;
	searchCode(repositoryFullName: string, query: string): Promise<GitHubCodeSearchResult[]>;
	getRecentRelatedPRs(repositoryFullName: string, jiraKey: string): Promise<GitHubPRContext[]>;
	preparePRContext(repositoryFullName: string, branchName: string): Promise<PRContext>;
}

export interface ExternalToolAdapter {
	jira: JiraProvider;
	figma: FigmaProvider;
	github: GitHubProvider;
}

export interface AIPlanInput {
	classification?: Classification;
	issue: JiraIssueContext;
	links: ExternalLink[];
	repoContext: RepoContext;
	config: VibeConfig;
}

export interface AIStepExecutionInput {
	jiraKey: string;
	step: PlanStep;
	repoContext: RepoContext;
	fileSummaries: Array<{ path: string; excerpt: string }>;
	dryRun?: boolean;
}

export interface AIProvider {
	generatePlan(input: AIPlanInput): Promise<ExecutionPlanDraft>;
	prepareStepExecution(input: AIStepExecutionInput): Promise<StepExecutionDraft>;
}

export interface RepoAnalyzerInput {
	localRepoPath: string;
	repositoryFullName?: string;
	githubContext?: GitHubRepoContext;
}

export interface RepoAnalyzer {
	analyze(input: RepoAnalyzerInput): Promise<RepoContext>;
}

export interface PlanReviewInput {
	diagnosticOnly?: boolean;
	jiraKey: string;
	issue: JiraIssueContext;
	links: ExternalLink[];
	repoContext: RepoContext;
	plan: ExecutionPlan;
	config: VibeConfig;
	iteration: number;
	target?: {
		rootDir: string;
		sourceRoot?: string;
	};
}

export interface PlanReviewer {
	review(input: PlanReviewInput): PlanReview;
}

export interface CodeReviewInput {
	jiraKey: string;
	step: PlanStep;
	changedFiles: string[];
	diffStats: DiffStat[];
	repoContext: RepoContext;
	scopeResult: DiffGuardResult;
	config: VibeConfig;
	iteration: number;
}

export interface CodeReviewer {
	review(input: CodeReviewInput): CodeReview;
}

export interface StepExecutor {
	execute(input: ExecuteStepInput): Promise<ExecuteStepResult>;
}

export interface LocalGitService {
	ensureCleanWorktree(): Promise<void>;
	checkoutBaseBranch(baseBranch: string): Promise<void>;
	pullBaseBranch(baseBranch: string): Promise<void>;
	/** Creates and checks out the branch, from `startPoint` when given, otherwise from HEAD. */
	createBranch(branchName: string, startPoint?: string): Promise<void>;
	getDiffFiles(): Promise<string[]>;
	getDiffStat(): Promise<DiffStat[]>;
	addFiles(files: string[]): Promise<void>;
	commit(message: string): Promise<string>;
	getCurrentBranch(): Promise<string>;
	listCommitsSince(baseBranch: string): Promise<Array<{ sha: string; message: string }>>;
	listChangedFiles(range: string): Promise<string[]>;
}

export interface VerifyService {
	run(commands: string[]): Promise<CommandResult[]>;
}

export interface TaskRequirement {
	version: '1.0.0';
	issue: JiraIssueContext;
	source?: { provider: string; url: string; fetchedAt: string };
	materials: { reference: string; content: string }[];
}
export interface TaskStore {
	taskDir(jiraKey: string): string;
	startRun<T>(jiraKey: string, initialize: () => Promise<T>): Promise<T>;
	loadIssue(jiraKey: string): Promise<JiraIssueContext | null>;
	saveIssue(jiraKey: string, issue: JiraIssueContext): Promise<void>;
	loadRequirement(jiraKey: string): Promise<TaskRequirement | null>;
	saveRequirement(jiraKey: string, requirement: TaskRequirement): Promise<void>;
	loadRepoContext(jiraKey: string): Promise<RepoContext | null>;
	saveRepoContext(jiraKey: string, repoContext: RepoContext): Promise<void>;
	loadPlan(jiraKey: string): Promise<ExecutionPlan | null>;
	savePlan(jiraKey: string, plan: ExecutionPlan): Promise<void>;
	loadProgress(jiraKey: string): Promise<ProgressState | null>;
	saveProgress(jiraKey: string, progress: ProgressState): Promise<void>;
	writeTaskFile(jiraKey: string, name: string, content: string): Promise<string>;
	writeReport(jiraKey: string, name: string, content: string): Promise<string>;
	appendLog(jiraKey: string, name: string, line: string): Promise<string>;
	readLog(jiraKey: string, name: string): Promise<string | null>;
	clearStateDir(): Promise<boolean>;
}

export interface WorkflowOrchestrator {
	startTask(jiraKey: string, options?: StartTaskOptions): Promise<StartTaskResult>;
	buildContext(jiraKey: string, options?: ContextOptions): Promise<ContextResult>;
	generatePlan(jiraKey: string, options?: { draft?: ExecutionPlanDraft }): Promise<PlanResult>;
	amendPlan(jiraKey: string, amendment: PlanAmendment): Promise<PlanResult>;
	reviewPlan(jiraKey: string): Promise<ReviewResult>;
	executeStep(jiraKey: string, stepId: number, options?: { dryRun?: boolean }): Promise<ExecuteStepResult>;
	reviewCode(jiraKey: string, stepId: number): Promise<CodeReviewResult>;
	commitStep(jiraKey: string, stepId: number): Promise<CommitStepResult>;
	verifyTask(jiraKey: string, resumeChecks?: boolean): Promise<VerifyResult>;
	preparePR(jiraKey: string): Promise<PRResult>;
	resumeTask(jiraKey: string): Promise<ResumeResult>;
	abortTask(jiraKey: string): Promise<AbortTaskResult>;
	addStepScope(
		jiraKey: string,
		stepId: number,
		files: string[],
		verifyCommands?: string[],
		options?: { fromDiff?: boolean }
	): Promise<ScopeStepResult>;
	addFixStep(jiraKey: string, message: string, files: string[], options?: AddStepOptions): Promise<FixStepResult>;
	tweakTask(jiraKey: string, message: string, options?: { type?: StepType }): Promise<TweakResult>;
	syncTask(jiraKey: string): Promise<SyncResult>;
	joinGroup(jiraKey: string, groupId: string): Promise<GroupResult>;
	syncGroup(jiraKey: string): Promise<GroupResult>;
	adoptTask(jiraKey: string): Promise<AdoptTaskResult>;
	buildBrief(jiraKey: string, options: BriefOptions): Promise<BriefResult>;
	recordHandoff(jiraKey: string, stepId: number, text: string): Promise<HandoffResult>;
	retroTask(jiraKey: string): Promise<{ jiraKey: string; reportPath: string }>;
	learnTask(jiraKey: string, options?: { retro?: boolean }): Promise<LearnResult>;
	listLessons(): Promise<LessonRecord[]>;
	setLessonStatus(id: string, status: 'approved' | 'rejected'): Promise<LessonRecord>;
}

export interface WorkflowOrchestratorDeps {
	rootDir: string;
	stateRoot: string;
	config: VibeConfig;
	tools: ExternalToolAdapter;
	repoAnalyzer: RepoAnalyzer;
	planner: {
		generate(params: AIPlanInput & { jiraKey: string }): Promise<ExecutionPlan>;
		fromDraft(jiraKey: string, issueSummary: string, draft: ExecutionPlanDraft): ExecutionPlan;
		render(plan: ExecutionPlan): string;
	};
	executor: StepExecutor;
	planReviewer: PlanReviewer;
	codeReviewer: CodeReviewer;
	gitService: LocalGitService;
	verifyService: VerifyService;
	taskStore: TaskStore;
	aiProvider: AIProvider;
	diffGuard: DiffGuard;
	prBuilder: PRBuilder;
}
