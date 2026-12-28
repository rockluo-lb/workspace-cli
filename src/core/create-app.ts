import { DefaultDiffGuard } from './execution/diff-guard.js';
import { DefaultStepExecutor } from './execution/step-executor.js';
import { SimpleGitService } from './git/local-git-service.js';
import { ShellVerifyService } from './git/verify-service.js';
import { DefaultWorkflowOrchestrator } from './orchestrator/workflow-orchestrator.js';
import { HeuristicCodeReviewer } from './planning/code-reviewer.js';
import { MockAIProvider } from './planning/mock-ai-provider.js';
import { HeuristicPlanReviewer } from './planning/plan-reviewer.js';
import { DefaultPlanner } from './planning/planner.js';
import { DefaultRepoContextAnalyzer } from './repo/repo-context-analyzer.js';
import { loadOrCreateConfig, readConfig } from './shared/config.js';
import { createLogger } from './shared/logger.js';
import { ensureStateBaseDir, resolveWorkspaceStateDir, type StateBaseInit } from './shared/state-paths.js';
import { FileTaskStore } from './state/task-store.js';
import { MarkdownPrBuilder } from './templates/pr-builder.js';
import { createExternalToolAdapter } from './tools/tool-factory.js';

export async function createApp(rootDir: string, initialized?: StateBaseInit) {
	const stateBase = initialized ?? (await ensureStateBaseDir());
	const stateRoot = resolveWorkspaceStateDir(rootDir, stateBase.baseDir);
	const config = await loadOrCreateConfig(rootDir, stateRoot);
	return { stateBase, ...assembleApp(rootDir, stateRoot, config) };
}

export async function createQueryApp(rootDir: string, baseDir?: string) {
	const stateRoot = resolveWorkspaceStateDir(rootDir, baseDir);
	return assembleApp(rootDir, stateRoot, await readConfig(rootDir, stateRoot));
}

function assembleApp(rootDir: string, stateRoot: string, config: Awaited<ReturnType<typeof readConfig>>) {
	const logger = createLogger();
	const tools = createExternalToolAdapter(config);
	const aiProvider = new MockAIProvider();
	const repoAnalyzer = new DefaultRepoContextAnalyzer();
	const planner = new DefaultPlanner(aiProvider, config);
	const planReviewer = new HeuristicPlanReviewer();
	const codeReviewer = new HeuristicCodeReviewer();
	const verifyService = new ShellVerifyService(rootDir);
	const executor = new DefaultStepExecutor(rootDir, aiProvider, verifyService);
	const taskStore = new FileTaskStore(stateRoot);
	const orchestrator = new DefaultWorkflowOrchestrator({
		rootDir,
		stateRoot,
		config,
		tools,
		repoAnalyzer,
		planner,
		executor,
		planReviewer,
		codeReviewer,
		gitService: new SimpleGitService(rootDir),
		verifyService,
		taskStore,
		aiProvider,
		diffGuard: new DefaultDiffGuard(rootDir),
		prBuilder: new MarkdownPrBuilder(),
	});

	return {
		stateRoot,
		config,
		logger,
		tools,
		aiProvider,
		repoAnalyzer,
		planner,
		planReviewer,
		codeReviewer,
		verifyService,
		executor,
		taskStore,
		orchestrator,
	};
}
