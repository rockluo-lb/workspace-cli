import fs from 'fs-extra';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dashboardQueries } from '../../src/application/queries/dashboard.js';
import { pendingDecision, recordDecision } from '../../src/core/approval/decision.js';
import { createApp } from '../../src/core/create-app.js';
import { hash } from '../../src/core/portable/artifacts.js';
import { resolveWorkspaceStateDir, workspaceId } from '../../src/core/shared/state-paths.js';
import type { ExecutionPlan, ProgressState } from '../../src/core/shared/types.js';
import { createTempDir, initGitRepo, run, useTempStateRoot } from '../helpers/test-env.js';

function commitOpenSteps(root: string, plan: ExecutionPlan, progress: ProgressState) {
	for (const step of plan.steps) {
		if (step.status === 'committed') continue;
		run('git', ['commit', '--allow-empty', '-m', step.commitMessage], root);
		progress.commits.push({
			step: step.id,
			sha: run('git', ['rev-parse', 'HEAD'], root),
			message: step.commitMessage,
		});
	}
}

async function confirmPending(app: Awaited<ReturnType<typeof createApp>>, key: string) {
	const pending = pendingDecision((await app.taskStore.loadProgress(key))!, await app.taskStore.loadPlan(key));
	if (!pending?.digest) throw new Error('Expected a pending decision');
	await recordDecision(app.taskStore, key, {
		kind: 'vibe-human-approval-v1',
		jiraKey: key,
		stage: pending.stage,
		digest: pending.digest,
		approvedBy: 'test-reviewer',
		reason: 'Checked the scoped change',
	});
}

describe('workflow integration', () => {
	afterEach(() => {
		delete process.env.VIBE_STATE_ROOT;
		delete process.env.VIBE_JIRA_FIXTURES;
	});

	it('starts a fresh Jira run without inheriting the previous plan or dispatch state', async () => {
		const root = await createTempDir('vibe-restart-');
		const state = await useTempStateRoot();
		await initGitRepo(root);
		const app = await createApp(root);
		const key = 'PJ-1';
		const issueFile = path.join(state, 'issue.json');
		const start = async (summary: string, enabledSkills?: string[]) => {
			await fs.writeJson(issueFile, {
				version: '1.0.0',
				source: {
					provider: 'integration-harness',
					url: 'https://example.atlassian.net/browse/PJ-1',
					fetchedAt: '2026-11-30T00:00:00Z',
				},
				issue: { key, summary, acceptanceCriteria: [summary], labels: [], links: [] },
				materials: [],
			});
			return app.orchestrator.startTask(key, { issueFile, base: 'main', leadSessionId: 'lead', enabledSkills });
		};
		const { taskDir, planningSkills } = await start('First requirement');
		const first = (await app.taskStore.loadProgress(key))!.portable!;
		const entry = first.definitions!.skills.find((skill) => skill.id === 'requirement-analysis')!;
		expect(planningSkills).toEqual([{ id: 'requirement-analysis', snapshotPath: entry.snapshotPath }]);
		expect(entry.roles).toEqual(['lead']);
		const instructions = await fs.readFile(entry.snapshotPath, 'utf8');
		expect(hash(instructions)).toBe(entry.contentHash);
		const references = ['bugfix', 'feature', 'migration', 'refactor'].map((name) => 'references/' + name + '.md');
		expect(entry.attachments).toHaveLength(references.length);
		for (const relative of references) {
			expect(instructions).toContain('](' + relative + ')');
			const file = path.resolve(path.dirname(entry.snapshotPath), relative);
			expect(entry.attachments).toContainEqual(
				expect.objectContaining({ snapshotPath: file, contentHash: hash(await fs.readFile(file)) })
			);
		}
		const context = await app.orchestrator.buildContext(key);
		const id = context.acceptanceCriteria![0]!.id;
		const steps = [{ title: 'Update README', expectedFiles: ['README.md'] }];
		await app.orchestrator.generatePlan(key, {
			draft: {
				spec: {
					objective: 'Old objective',
					verificationMethods: { [id]: ['static'] },
					currentBehavior: [],
					expectedBehavior: [],
					inScope: [],
					outOfScope: [],
					constraints: [],
					openQuestions: [],
				},
				steps: [{ ...steps[0]!, acceptanceIds: [id] }],
			},
		});
		await app.orchestrator.abortTask(key);
		const artifacts = [
			'plan.json',
			'repo-context.json',
			'reports/context.md',
			'logs/handoff.md',
			'attempts/old/dispatch.json',
			'active-dispatch.json',
		];
		for (const file of artifacts.slice(3)) await fs.outputJson(path.join(taskDir, file), { old: true });
		await expect(start('Second requirement')).rejects.toThrow(/Branch already exists/);
		expect((await app.taskStore.loadPlan(key))?.spec?.objective).toBe('Old objective');
		run('git', ['branch', '-m', 'previous-run'], root);
		const restarted = await start('Second requirement', ['software-architecture']);
		expect(restarted.planningSkills?.map((s) => s.id)).toEqual(['requirement-analysis', 'software-architecture']);
		for (const file of artifacts) {
			expect(await fs.pathExists(path.join(taskDir, file)), file).toBe(false);
		}
		expect((await app.taskStore.loadProgress(key))?.portable?.runId).not.toBe(first.runId);
		const restartedContext = await app.orchestrator.buildContext(key);
		await app.orchestrator.generatePlan(key, {
			draft: { steps: [{ ...steps[0]!, acceptanceIds: [restartedContext.acceptanceCriteria![0]!.id] }] },
		});
		expect((await app.taskStore.loadPlan(key))?.spec?.objective).toBe('Second requirement');
	});

	it('runs portable roles with immutable briefs, independent review and stale-result gates', async () => {
		const root = await createTempDir('vibe-portable-');
		const state = await useTempStateRoot();
		await initGitRepo(root);
		const stateRoot = resolveWorkspaceStateDir(root, state);
		await fs.ensureDir(stateRoot);
		await fs.writeJson(path.join(stateRoot, 'config.json'), {
			verify: { stepCommands: ['git status --short'], taskCommands: ['git status --short'] },
		});
		// Controlled integration input, not a live Jira end-to-end trace.
		const input = path.join(state, 'issue.json');
		await fs.writeJson(input, {
			version: '1.0.0',
			source: {
				provider: 'integration-harness',
				url: 'https://example.atlassian.net/browse/PJ-1',
				fetchedAt: '2026-11-30T00:00:00Z',
			},
			issue: {
				key: 'PJ-1',
				summary: 'Update README',
				acceptanceCriteria: ['README contains the update'],
				labels: [],
				links: [],
			},
			materials: [],
		});
		const app = await createApp(root);
		await app.orchestrator.startTask('PJ-1', { issueFile: input, base: 'main', leadSessionId: 'lead' });
		const context = await app.orchestrator.buildContext('PJ-1');
		expect((await app.orchestrator.resumeTask('PJ-1')).nextAction).toBe('vibe plan PJ-1 --from <plan.json>');
		const id = context.acceptanceCriteria![0]!.id;
		const makeBrief = async (
			role: 'coding' | 'plan-review' | 'branch-review' | 'verify',
			session: string,
			stepId?: number
		) => {
			const built = await app.orchestrator.buildBrief('PJ-1', { role, stepId });
			const brief = await fs.readJson(built.jsonPath!);
			await app.orchestrator.portable.dispatch('PJ-1', built.attemptId!, session);
			await fs.writeFile(brief.reportPath, `${role} report`);
			return {
				built,
				brief,
				base: {
					contractVersion: '1.0.0',
					runId: brief.runId,
					attemptId: brief.attemptId,
					jiraKey: 'PJ-1',
					role,
					sessionId: session,
					briefHash: built.briefHash,
					reportPath: brief.reportPath,
					openQuestions: [],
					verdict: 'pass',
				},
			};
		};

		const approvePlan = async () => {
			const { base } = await makeBrief('plan-review', 'review-1');
			await app.orchestrator.portable.accept('PJ-1', {
				...base,
				findings: [],
				acceptance: [
					{
						id,
						status: 'covered',
						evidence: [{ reference: 'plan.json', observation: 'README update mapped to step 1' }],
					},
				],
			});
		};
		await expect(app.orchestrator.generatePlan('PJ-1')).rejects.toThrow(/agent-authored/);
		await app.orchestrator.generatePlan('PJ-1', {
			draft: {
				steps: [
					{
						title: 'Update README',
						acceptanceIds: [id],
						description: 'Append the requested update',
						expectedFiles: ['README.md'],
					},
				],
			},
		});
		const review = await app.orchestrator.reviewPlan('PJ-1');
		expect(review.review.approved).toBe(true);
		await approvePlan();
		const prior = await app.orchestrator.buildBrief('PJ-1', { role: 'coding', stepId: 1 });
		expect(await fs.readFile(prior.jsonPath!, 'utf8')).not.toContain('skills/requirement-analysis/');
		const revisionDraft = {
			spec: {
				objective: 'Update',
				verificationMethods: { [id]: ['static' as const] },
				currentBehavior: [],
				expectedBehavior: [],
				inScope: [],
				outOfScope: [],
				constraints: [],
				openQuestions: [],
			},
			steps: [
				{
					title: 'Update README',
					expectedFiles: ['README.md'],
					acceptanceIds: [id],
					verifyCommands: ['git diff --check'],
				},
			],
			requirementRevisions: [
				{
					id: 'R1',
					decision: 'Use new wording',
					rationale: 'clarification',
					source: 'user',
					stepIds: [1],
					acceptanceIds: [id],
				},
			],
		};
		await expect(
			app.orchestrator.generatePlan('PJ-1', {
				draft: {
					...revisionDraft,
					spec: {
						...revisionDraft.spec,
						openQuestions: [{ question: 'Which wording?', severity: 'blocking' }],
					},
				},
			})
		).rejects.toThrow(/Which wording/);
		await expect(app.orchestrator.portable.dispatch('PJ-1', prior.attemptId!, 'old')).rejects.toThrow(
			/requirement decision/
		);
		expect((await app.orchestrator.resumeTask('PJ-1')).nextAction).toContain('Resolve blockers');
		await app.orchestrator.generatePlan('PJ-1', { draft: revisionDraft });
		expect((await app.orchestrator.resumeTask('PJ-1')).decision?.stage).toBe('requirement');
		await confirmPending(app, 'PJ-1');
		await app.orchestrator.reviewPlan('PJ-1');
		await approvePlan();
		await expect(app.orchestrator.portable.dispatch('PJ-1', prior.attemptId!, 'old')).rejects.toThrow(/stale/);
		const firstRevision = await app.orchestrator.buildBrief('PJ-1', { role: 'coding', stepId: 1 });
		await app.orchestrator.generatePlan('PJ-1', {
			draft: {
				...revisionDraft,
				requirementRevisions: [
					{
						...revisionDraft.requirementRevisions[0]!,
						id: 'R2',
						supersedes: 'R1',
						decision: 'Keep original wording',
					},
				],
			},
		});
		expect((await app.orchestrator.resumeTask('PJ-1')).decision?.stage).toBe('requirement');
		await confirmPending(app, 'PJ-1');
		await app.orchestrator.reviewPlan('PJ-1');
		await approvePlan();
		await expect(app.orchestrator.portable.dispatch('PJ-1', firstRevision.attemptId!, 'old')).rejects.toThrow(
			/stale/
		);
		await makeBrief('coding', 'coding-1', 1);
		const readme = path.join(root, 'README.md');
		const original = await fs.readFile(readme, 'utf8');
		await fs.appendFile(readme, 'Trailing spaces  \n');
		await expect(app.orchestrator.executeStep('PJ-1', 1)).rejects.toMatchObject({ code: 'VERIFY_FAILED' });
		expect((await app.orchestrator.resumeTask('PJ-1')).nextAction).toContain('Wait for coding-1');
		await app.orchestrator.portable.cancel('PJ-1', true);
		expect((await app.orchestrator.resumeTask('PJ-1')).nextAction).toContain('Preserve unfinished changes');
		expect(await fs.readFile(readme, 'utf8')).toContain('Trailing spaces');
		await fs.writeFile(readme, original);
		await app.orchestrator.buildContext('PJ-1');
		expect(await app.orchestrator.resumeTask('PJ-1')).toMatchObject({
			status: 'failed',
			nextAction: 'vibe dispatch PJ-1 --role coding --step 1 --session <worker-id>',
		});
		const noChange = await makeBrief('coding', 'coding-1', 1);
		const noChangeCheck = await app.orchestrator.executeStep('PJ-1', 1);
		const noChangeHandoff = await app.orchestrator.recordHandoff('PJ-1', 1, 'No changes');
		await app.orchestrator.portable.accept('PJ-1', {
			...noChange.base,
			step: 1,
			changedFiles: [],
			checks: noChangeCheck.verifyResults,
			handoffPath: noChangeHandoff.logPath,
		});
		expect((await app.orchestrator.resumeTask('PJ-1')).nextAction).toBe(
			'vibe dispatch PJ-1 --role coding --step 1 --session <worker-id>'
		);
		const coding = await makeBrief('coding', 'coding-1', 1);
		await expect(app.orchestrator.portable.dispatch('PJ-1', coding.built.attemptId!, 'other')).rejects.toThrow();
		await fs.appendFile(path.join(root, 'README.md'), 'Update\n');
		const checked = await app.orchestrator.executeStep('PJ-1', 1);
		const handoff = await app.orchestrator.recordHandoff('PJ-1', 1, 'Updated README');
		const codingResult = {
			...coding.base,
			step: 1,
			changedFiles: ['README.md'],
			checks: checked.verifyResults,
			handoffPath: handoff.logPath,
		};
		await expect(app.orchestrator.commitStep('PJ-1', 1)).rejects.toThrow(/active worker/);
		await app.orchestrator.portable.accept('PJ-1', codingResult);
		expect((await app.orchestrator.resumeTask('PJ-1')).nextAction).toBe('vibe commit PJ-1 --step 1');
		await fs.appendFile(path.join(root, 'README.md'), 'Unchecked\n');
		await expect(app.orchestrator.commitStep('PJ-1', 1)).rejects.toMatchObject({ code: 'STEP_NOT_CHECKED' });
		await fs.writeFile(path.join(root, 'README.md'), '# Test Repo\nUpdate\n');
		await app.orchestrator.commitStep('PJ-1', 1);
		await expect(app.orchestrator.verifyTask('PJ-1')).rejects.toMatchObject({ code: 'CODE_REVIEW_NOT_PASSED' });
		expect((await app.orchestrator.resumeTask('PJ-1')).nextAction).toContain('--role branch-review');
		const firstReview = await app.orchestrator.buildBrief('PJ-1', { role: 'branch-review' });
		await expect(app.orchestrator.portable.dispatch('PJ-1', firstReview.attemptId!, 'coding-1')).rejects.toThrow(
			/Use the task reviewer session/
		);
		await app.orchestrator.portable.dispatch('PJ-1', firstReview.attemptId!, 'review-1');
		await expect(app.orchestrator.portable.cancel('PJ-1', false)).rejects.toThrow(/Stop/);
		await app.orchestrator.portable.cancel('PJ-1', true);
		const branch = await makeBrief('branch-review', 'review-1');
		const checkedFiles = [{ reference: 'README.md', observation: 'Read updated wording' }];
		const reviewEvidence = {
			acceptance: [{ id, status: 'covered', evidence: checkedFiles }],
			checked: checkedFiles,
			unreviewed: [],
		};
		const branchResult = {
			...reviewEvidence,
			...branch.base,
			baseSha: branch.brief.repository.baseSha,
			headSha: branch.brief.repository.headSha,
			findings: [],
		};
		await expect(app.orchestrator.portable.accept('PJ-1', { ...branchResult, headSha: 'stale' })).rejects.toThrow(
			/endpoints/
		);
		await expect(app.orchestrator.portable.accept('PJ-1', { ...branchResult, acceptance: [] })).rejects.toThrow(
			/one acceptance outcome/
		);
		await expect(app.orchestrator.portable.accept('PJ-1', { ...branchResult, checked: [] })).rejects.toThrow(
			/checked evidence/
		);
		await expect(
			app.orchestrator.portable.accept('PJ-1', { ...branchResult, unreviewed: undefined })
		).rejects.toThrow(/unreviewed scope/);
		const receipt = await app.orchestrator.portable.accept('PJ-1', branchResult);
		const attempt = path.dirname(receipt.receiptPath);
		expect(await fs.readFile(path.join(attempt, 'acceptance.md'), 'utf8')).toContain(id);
		expect(await fs.readFile(path.join(attempt, 'branch-review-evidence.md'), 'utf8')).toContain(
			'Read updated wording'
		);
		const taskCommands = app.config.verify.taskCommands;
		app.config.verify.taskCommands = ['node -e "process.exit(1)"'];
		await makeBrief('verify', 'verify-interrupted');
		await expect(app.orchestrator.verifyTask('PJ-1')).rejects.toMatchObject({ code: 'VERIFY_FAILED' });
		await app.orchestrator.portable.cancel('PJ-1', true);
		await app.orchestrator.buildContext('PJ-1');
		expect(await app.orchestrator.resumeTask('PJ-1')).toMatchObject({
			status: 'failed',
			nextAction: 'vibe dispatch PJ-1 --role verify --session <worker-id>',
		});
		app.config.verify.taskCommands = taskCommands;
		const verify = await makeBrief('verify', 'verify-1');
		const verified = await app.orchestrator.verifyTask('PJ-1');
		await expect(app.orchestrator.portable.ensureIdle('PJ-1')).rejects.toThrow(/active worker/);
		await expect(app.orchestrator.preparePR('PJ-1')).rejects.toThrow(/verifying, not pr_ready/);
		const capture = path.join(state, 'capture.tmp');
		const png = Buffer.from(
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
			'base64'
		);
		await fs.writeFile(capture, png);
		const shot = await app.orchestrator.portable.screenshot('PJ-1', capture, '长标题', true);
		expect(shot.reference).toMatch(/^screenshots\/PJ-1-长标题-mock-.*\.png$/);
		await fs.unlink(capture);
		await app.orchestrator.portable.accept('PJ-1', {
			...verify.base,
			headSha: verify.brief.repository.headSha,
			commands: verified.results,
			missingCommands: [],
			acceptance: [
				{
					id,
					status: 'passed',
					evidence: [
						{ kind: 'static', reference: 'README.md', observation: 'Updated' },
						{ kind: 'visual', reference: shot.reference, observation: '模拟数据，长标题显示省略号' },
					],
				},
			],
		});
		expect((await app.orchestrator.preparePR('PJ-1')).content).toContain('PJ-1');
		const originalCommands = app.config.verify.taskCommands;
		try {
			for (const commands of [['node --version'], [...originalCommands, 'node --version']]) {
				app.config.verify.taskCommands = commands;
				expect((await app.orchestrator.resumeTask('PJ-1')).actionKind).toBe('verify');
				await expect(app.orchestrator.preparePR('PJ-1')).rejects.toMatchObject({ code: 'TASK_NOT_VERIFIED' });
			}
		} finally {
			app.config.verify.taskCommands = originalCommands;
		}
		expect((await app.orchestrator.preparePR('PJ-1')).content).toContain('PJ-1');
		const view = await (await dashboardQueries(root)).get('PJ-1');
		const image = view.task.artifacts.find(
			(a) => a.name === 'attempts/' + verify.brief.attemptId + '/' + shot.reference
		);
		expect((await view.artifact(image!.id)).bytes).toEqual(png);
		expect(view.task.matrix[0]?.verification?.evidence?.[1]?.reference).toBe(shot.reference);
		const modified = Buffer.from(png);
		modified[42] = 0;
		await fs.writeFile(shot.file, modified);
		await expect(app.orchestrator.portable.requirePass('PJ-1', 'verify')).rejects.toThrow(/Screenshot changed/);
		await fs.writeFile(shot.file, png);
		const beforeRepair = (await app.taskStore.loadProgress('PJ-1'))!;
		const reviewed = (await app.taskStore.loadPlan('PJ-1'))!;
		const failures = vi.spyOn(app.orchestrator.portable, 'failedRepairCriteria');
		const repairPaths = ['README.md'];
		for (const failed of [[], ['unrelated']]) {
			failures.mockResolvedValueOnce(failed);
			expect(
				await app.orchestrator.startFix('PJ-1', 'Correct style', repairPaths, {
					type: 'style',
					todoToken: 'same',
				})
			).toMatchObject({ fixId: 'FIX-001', nextAction: 'vibe resume PJ-1' });
			const pendingFix = await app.taskStore.loadProgress('PJ-1');
			await expect(
				app.orchestrator.startFix('PJ-1', 'Duplicate', repairPaths, { todoToken: 'same' })
			).rejects.toThrow(/already queued/);
			await expect(
				app.orchestrator.startFix('PJ-1', 'Failed', repairPaths, { failedAcceptance: id })
			).rejects.toThrow(/pending local/);
			expect(await app.taskStore.loadProgress('PJ-1')).toEqual(pendingFix);
			expect(await app.taskStore.loadPlan('PJ-1')).toEqual(reviewed);
			await app.taskStore.saveProgress('PJ-1', beforeRepair);
		}
		const request = { requestId: 'feedback-1', fingerprint: 'test' };
		const withFeedback = {
			...beforeRepair,
			acceptanceFeedback: [
				{
					request,
					runId: beforeRepair.portable!.runId,
					acceptanceId: id,
					attemptId: verify.brief.attemptId,
					author: 'reviewer',
					reason: '调整文案',
					at: new Date().toISOString(),
				},
			],
		};
		await app.taskStore.saveProgress('PJ-1', withFeedback);
		const retry = () =>
			app.orchestrator.startFix('PJ-1', 'Correct wording', repairPaths, {
				failedAcceptance: id,
				feedback: { id: request.requestId, request, author: 'lead' },
			});
		for (const stage of ['archive', 'progress']) {
			const write =
				stage === 'archive'
					? vi.spyOn(app.orchestrator.portable, 'archivePlan')
					: vi.spyOn(app.taskStore, 'saveProgress');
			write.mockRejectedValueOnce(new Error(stage));
			await expect(retry()).rejects.toThrow(stage);
			write.mockRestore();
			expect(await app.taskStore.loadPlan('PJ-1')).toEqual(reviewed);
			expect(await app.taskStore.loadProgress('PJ-1')).toEqual(withFeedback);
		}
		expect(await retry()).toMatchObject({ stepId: 2 });
		expect((await app.taskStore.loadProgress('PJ-1'))?.acceptanceFeedback?.[0]?.fix?.stepId).toBe(2);
		await expect(retry()).rejects.toThrow(/Invalid acceptance feedback/);
		expect((await app.taskStore.loadPlan('PJ-1'))?.steps).toHaveLength(2);
		await app.taskStore.savePlan('PJ-1', reviewed);
		await app.taskStore.saveProgress('PJ-1', beforeRepair);
		failures.mockResolvedValueOnce([id]);
		const repair = await app.orchestrator.startFix('PJ-1', 'Correct wording', repairPaths, {});
		failures.mockRestore();
		expect(repair).toMatchObject({ stepId: 2 });
		expect(repair.nextAction).toContain('--role coding --step 2');
		await expect(app.orchestrator.portable.requirePass('PJ-1', 'branch-review')).rejects.toThrow(/current passing/);
		// A later step reuses its developer with a new attempt and current brief.
		expect((await app.orchestrator.resumeTask('PJ-1')).devSession).toMatchObject({
			action: 'RESUME',
			sessionId: 'coding-1',
		});
		const fix = await makeBrief('coding', 'coding-1', 2);
		await fs.appendFile(path.join(root, 'README.md'), 'Fix\n');
		const fixCheck = await app.orchestrator.executeStep('PJ-1', 2);
		const fixHandoff = await app.orchestrator.recordHandoff('PJ-1', 2, 'Corrected wording');
		await app.orchestrator.portable.accept('PJ-1', {
			...fix.base,
			step: 2,
			changedFiles: ['README.md'],
			// Workers report command and exit code; the CLI keeps the output.
			checks: (fixCheck.verifyResults ?? []).map(({ command, code }) => ({ command, code })),
			handoffPath: fixHandoff.logPath,
		});
		await app.orchestrator.commitStep('PJ-1', 2);
		await expect(app.orchestrator.verifyTask('PJ-1')).rejects.toMatchObject({ code: 'CODE_REVIEW_NOT_PASSED' });

		// The next review covers only the changes since the last passing review.
		const second = await makeBrief('branch-review', 'review-1');
		expect(second.brief.reviewBaseSha).toBe(branch.brief.repository.headSha);
		expect(second.brief.diffRange).toBe(`${branch.brief.repository.headSha}..${second.brief.repository.headSha}`);
		const secondResult = {
			...reviewEvidence,
			...second.base,
			baseSha: second.brief.reviewBaseSha,
			headSha: second.brief.repository.headSha,
			findings: [],
		};
		await expect(
			app.orchestrator.portable.accept('PJ-1', { ...secondResult, baseSha: second.brief.repository.baseSha })
		).rejects.toThrow(/endpoints/);
		await expect(
			app.orchestrator.portable.accept('PJ-1', { ...secondResult, acceptance: [{ id, status: 'covered' }] })
		).rejects.toThrow(/requires acceptance evidence/);
		const finding = {
			step: 2,
			file: 'README.md',
			trigger: 'Reading instructions',
			impact: 'Missing context',
			evidence: checkedFiles,
		};
		await app.orchestrator.portable.accept('PJ-1', {
			...secondResult,
			verdict: 'fail',
			findings: [
				{ ...finding, id: 'BR-1', problem: 'Incomplete wording', suggestedChange: 'Add example' },
				{ ...finding, id: 'BR-2', problem: 'No reference', suggestedChange: 'Add link' },
			],
		});
		const first = await app.orchestrator.addFixStep('PJ-1', 'Add example', [], { findingIds: ['BR-1'] });
		expect(first.expectedFiles).toEqual(['README.md']);
		await expect(app.orchestrator.addFixStep('PJ-1', 'Duplicate', [], { findingIds: ['BR-1'] })).rejects.toThrow(
			/already references/
		);
		await expect(
			app.orchestrator.addFixStep('PJ-1', 'Expand', ['outside.ts'], { acceptanceIds: [id] })
		).rejects.toThrow(/only repairs/);
		const queued = await app.orchestrator.addFixStep('PJ-1', 'Add link', [], { findingIds: ['BR-2'] });
		expect(queued.nextAction).toContain('--step ' + first.stepId);
		for (const [stepId, description] of [
			[first.stepId, 'Example'],
			[queued.stepId, 'Link'],
		] as const) {
			expect((await app.orchestrator.resumeTask('PJ-1')).nextAction).toContain('--role coding --step ' + stepId);
			const correction = await makeBrief('coding', 'coding-1', stepId);
			expect(correction.brief.step.reviewSource.attemptId).toBe(second.base.attemptId);
			await fs.appendFile(path.join(root, 'README.md'), description + '\n');
			const checksAfterFix = await app.orchestrator.executeStep('PJ-1', stepId);
			const handoffAfterFix = await app.orchestrator.recordHandoff('PJ-1', stepId, description);
			await app.orchestrator.portable.accept('PJ-1', {
				...correction.base,
				step: stepId,
				changedFiles: ['README.md'],
				checks: checksAfterFix.verifyResults,
				handoffPath: handoffAfterFix.logPath,
			});
			await app.orchestrator.commitStep('PJ-1', stepId);
		}
		expect((await app.orchestrator.resumeTask('PJ-1')).actionKind).toBe('branch-review');
		const followupReview = await makeBrief('branch-review', 'review-1');
		expect(followupReview.brief.reviewBaseSha).toBe(second.brief.repository.headSha);
		await app.orchestrator.portable.accept('PJ-1', {
			...secondResult,
			...followupReview.base,
			baseSha: followupReview.brief.reviewBaseSha,
			headSha: followupReview.brief.repository.headSha,
			resolvedFindingIds: ['BR-1', 'BR-2'],
		});
		await app.orchestrator.portable.requirePass('PJ-1', 'branch-review');

		// A browser blocker can be cleared without rerunning successful checks or accepting stale evidence.
		const blocked = await app.orchestrator.buildBrief('PJ-1', { role: 'verify' });
		await app.orchestrator.portable.dispatch('PJ-1', blocked.attemptId!, 'verify-2');
		const firstChecks = await app.orchestrator.verifyTask('PJ-1', true);
		expect(firstChecks.reusedFrom).toBeUndefined();
		const active = await app.orchestrator.portable.activeBrief('PJ-1');
		expect(active?.resultTemplate).toMatchObject({
			attemptId: blocked.attemptId,
			acceptance: [{ id, status: '' }],
		});
		await app.orchestrator.portable.acceptFile(
			'PJ-1',
			Buffer.from(
				JSON.stringify({
					...active?.resultTemplate,
					summary: '等待登录',
					verdict: 'blocked',
					openQuestions: ['请确认登录'],
					acceptance: [{ id, status: 'blocked', reason: '等待登录' }],
				})
			)
		);
		expect(await app.orchestrator.resumeTask('PJ-1')).toMatchObject({
			actionKind: 'ask',
			worker: { action: 'RESUME', sessionId: 'verify-2' },
		});
		const finalVerify = await makeBrief('verify', 'verify-2');
		const checks = await app.orchestrator.verifyTask('PJ-1', true);
		expect(checks.reusedFrom).toBe(blocked.attemptId);
		await expect(app.orchestrator.preparePR('PJ-1')).rejects.toThrow(/verifying, not pr_ready/);
		await app.orchestrator.portable.accept('PJ-1', {
			...finalVerify.base,
			headSha: finalVerify.brief.repository.headSha,
			commands: checks.results,
			missingCommands: [],
			acceptance: [
				{
					id,
					status: 'passed',
					evidence: [{ kind: 'static', reference: 'README.md', observation: 'Updated' }],
				},
			],
		});
		const delivered = await app.orchestrator.preparePR('PJ-1');
		expect(delivered.content).toContain('Recorded evidence is static only');
		const edited = delivered.content + '人工备注';
		await fs.writeFile(delivered.reportPath, edited);
		await expect(app.orchestrator.preparePR('PJ-1')).rejects.toThrow(/草稿/);
		expect(await fs.readFile(delivered.reportPath, 'utf8')).toBe(edited);
		// Material retrieved after start is added to the imported issue and the context.
		const material = path.join(state, 'material.json');
		await fs.writeJson(material, {
			reference: 'https://www.figma.com/design/abc/File?node-id=1-2',
			content: 'Delivered design for the empty state',
		});
		await app.orchestrator.buildContext('PJ-1', { materialsFile: material });
		await expect(app.orchestrator.preparePR('PJ-1')).rejects.toThrow(/requirement decision/);
		await confirmPending(app, 'PJ-1');
		await expect(app.orchestrator.preparePR('PJ-1')).rejects.toMatchObject({ code: 'PLAN_NOT_APPROVED' });
		await approvePlan();
		await expect(app.orchestrator.preparePR('PJ-1')).rejects.toMatchObject({ code: 'CODE_REVIEW_NOT_PASSED' });
		await expect(app.orchestrator.portable.requirePass('PJ-1', 'verify')).rejects.toMatchObject({
			code: 'TASK_NOT_VERIFIED',
		});
		const refreshed = await app.orchestrator.buildBrief('PJ-1', { role: 'branch-review' });
		expect((await fs.readJson(refreshed.jsonPath!)).reviewBaseSha).toBe(branch.brief.repository.baseSha);
		const requirement = await app.taskStore.loadRequirement('PJ-1');
		const links = requirement!.issue.links;
		expect(requirement?.materials).toContainEqual(await fs.readJson(material));
		const files = await fs.readdir(path.join(stateRoot, 'tasks/PJ-1'));
		expect(files).toContain('requirement.json');
		for (const legacy of ['issue-import.json', 'issue.json', 'links.json']) expect(files).not.toContain(legacy);
		expect(links.some((link) => link.type === 'figma' && link.source === 'manual')).toBe(true);
		expect(await fs.pathExists(path.join(stateRoot, 'tasks/PJ-1/reports/context.md'))).toBe(false);
		const retained = await fs.readJson(refreshed.jsonPath!);
		expect((await fs.readJson(retained.contextPath)).materials).toContainEqual(await fs.readJson(material));
		expect(refreshed.reportPath).toBe(refreshed.jsonPath);
		expect(await fs.pathExists(path.join(path.dirname(refreshed.jsonPath!), 'brief.md'))).toBe(false);
		expect(await fs.pathExists(coding.built.jsonPath!)).toBe(true);
		expect(await fs.pathExists(branch.built.jsonPath!)).toBe(true);

		// Worker time is taken from dispatch to acceptance or cancellation, not from human hours.
		const record = await app.orchestrator.productivity.build('PJ-1');
		const retro = await app.orchestrator.retroTask('PJ-1');
		expect(retro.counts).toMatchObject({ repairSteps: 3, branchReviews: 3, blockedAttempts: 1 });
		expect(record.agentExecution.source).toBe('recorded');
		expect(record.rework).toMatchObject({ followUpSteps: 3, branchReviewRounds: 3, failedBranchReviews: 1 });
	}, 60_000);

	it('extends the plan, commits lead tweaks and records commits made outside vibe', async () => {
		const rootDir = await createTempDir('vibe-workflow-after-plan-');
		const stateBaseDir = await useTempStateRoot();
		const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
		await initGitRepo(rootDir);
		await fs.ensureDir(stateRoot);
		await fs.writeJson(path.join(stateRoot, 'config.json'), {
			verify: { stepCommands: ['node -e "process.exit(0)"'], taskCommands: ['node -e "process.exit(0)"'] },
		});
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-77');
		await app.orchestrator.generatePlan('CRMCN-77');
		const markDone = async () => {
			const plan = await app.taskStore.loadPlan('CRMCN-77');
			const progress = await app.taskStore.loadProgress('CRMCN-77');
			if (!plan || !progress) throw new Error('missing state');
			commitOpenSteps(rootDir, plan, progress);
			await app.taskStore.saveProgress('CRMCN-77', { ...progress, status: 'pr_ready' });
		};
		await markDone();

		const extension = await app.orchestrator.addFixStep('CRMCN-77', 'add sibling page', ['README.md'], {
			replan: true,
		});
		expect(extension.commitMessage).toBe('feat(CRMCN-77): add sibling page');
		expect(extension.nextAction).toBe('vibe review CRMCN-77');
		expect((await app.taskStore.loadProgress('CRMCN-77'))?.status).toBe('planned');
		const refactor = await markDone().then(() =>
			app.orchestrator.addFixStep('CRMCN-77', 'extract shared module', ['README.md'], { type: 'refactor' })
		);
		expect(refactor.commitMessage).toBe('refactor(CRMCN-77): extract shared module');
		await markDone();

		for (const index of [1, 2, 3, 4]) await fs.writeFile(path.join(rootDir, `extra-${index}.md`), 'x\n');
		await expect(app.orchestrator.tweakTask('CRMCN-77', 'too big')).rejects.toThrow(/at most 3 files/);
		for (const index of [1, 2, 3, 4]) await fs.remove(path.join(rootDir, `extra-${index}.md`));

		await fs.appendFile(path.join(rootDir, 'README.md'), 'padding\n');
		const priorHead = run('git', ['rev-parse', 'HEAD'], rootDir);
		app.config.verify.stepCommands = ['echo updated >> README.md'];
		await expect(app.orchestrator.tweakTask('CRMCN-77', 'fix padding')).rejects.toMatchObject({
			code: 'STEP_NOT_CHECKED',
		});
		expect(run('git', ['rev-parse', 'HEAD'], rootDir)).toBe(priorHead);
		app.config.verify.stepCommands = ['git diff --check'];
		const tweak = await app.orchestrator.tweakTask('CRMCN-77', 'fix padding', { type: 'style' });
		expect(run('git', ['log', '-1', '--pretty=%s'], rootDir)).toBe('style(CRMCN-77): fix padding');
		expect(tweak.files).toEqual(['README.md']);
		expect((await app.taskStore.loadProgress('CRMCN-77'))?.status).toBe('coding');
		expect(tweak.nextAction).toBe('vibe verify CRMCN-77');

		await fs.appendFile(path.join(rootDir, 'README.md'), 'review comment\n');
		run('git', ['commit', '-am', 'fix(CRMCN-77): address review comment'], rootDir);
		const sync = await app.orchestrator.syncTask('CRMCN-77');
		expect(sync.adopted.map((commit) => commit.message)).toEqual(['fix(CRMCN-77): address review comment']);
		expect(sync.missing).toEqual([]);
		const plan = await app.taskStore.loadPlan('CRMCN-77');
		expect(plan?.steps.at(-1)).toMatchObject({ status: 'committed', expectedFiles: ['README.md'] });
		expect((await app.orchestrator.syncTask('CRMCN-77')).adopted).toEqual([]);
	});

	it('runs the main task lifecycle', async () => {
		const rootDir = await createTempDir('vibe-workflow-');
		const stateBaseDir = await useTempStateRoot();
		const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
		await initGitRepo(rootDir);
		await fs.ensureDir(stateRoot);
		await fs.writeJson(path.join(stateRoot, 'config.json'), {
			verify: { stepCommands: ['git status --short'], taskCommands: [] },
		});

		const app = await createApp(rootDir);
		const start = await app.orchestrator.startTask('CRMCN-1234');
		expect(start.initialBranch).toBe('main');
		expect(start.baseBranch).toBe('main');
		expect(start.branch).toBe('feat/CRMCN-1234');
		expect(start.currentBranch).toBe('feat/CRMCN-1234');
		expect(await fs.pathExists(path.join(rootDir, '.vibe'))).toBe(false);
		expect(run('git', ['branch', '--show-current'], rootDir)).toBe('feat/CRMCN-1234');

		const plan = await app.orchestrator.generatePlan('CRMCN-1234');
		expect(plan.plan.steps.length).toBeGreaterThanOrEqual(3);
		expect(await fs.pathExists(path.join(stateRoot, 'tasks/CRMCN-1234/plan.md'))).toBe(false);
		expect(await fs.readJson(plan.reportPath)).toEqual({
			...plan.plan,
			steps: plan.plan.steps.map(({ status: _status, ...step }) => step),
		});
		expect(await app.taskStore.loadPlan('CRMCN-1234')).toEqual(plan.plan);

		await expect(app.orchestrator.executeStep('CRMCN-1234', 1, { dryRun: true })).rejects.toThrow(/not approved/);

		const review = await app.orchestrator.reviewPlan('CRMCN-1234');
		expect(typeof review.review.uncertaintyScore).toBe('number');
		expect(await fs.pathExists(path.join(stateRoot, 'tasks/CRMCN-1234/reports/review.md'))).toBe(true);
		if (!review.review.approved) {
			await app.orchestrator.reviewPlan('CRMCN-1234');
			const waiting = await app.orchestrator.reviewPlan('CRMCN-1234');
			if (waiting.review.needsDecision) {
				await expect(app.orchestrator.executeStep('CRMCN-1234', 1)).rejects.toThrow(/decision required/);
				await confirmPending(app, 'CRMCN-1234');
				await app.orchestrator.reviewPlan('CRMCN-1234');
			}
		}

		const preview = await app.orchestrator.executeStep('CRMCN-1234', 1, { dryRun: true });
		expect(preview.summary).toContain('step 1');
		expect(run('git', ['status', '--short'], rootDir)).toBe('');

		await fs.appendFile(path.join(rootDir, 'README.md'), 'Step 1 change\n', 'utf8');

		await expect(app.orchestrator.commitStep('CRMCN-1234', 1)).rejects.toMatchObject({
			code: 'STEP_NOT_CHECKED',
		});
		await app.orchestrator.reviewCode('CRMCN-1234', 1);
		await expect(app.orchestrator.commitStep('CRMCN-1234', 1)).rejects.toMatchObject({
			code: 'STEP_NOT_CHECKED',
		});
		await app.orchestrator.addStepScope('CRMCN-1234', 1, [], ['git status --short {files}']);
		await expect(app.orchestrator.executeStep('CRMCN-1234', 1)).rejects.toThrow(/No applicable step checks/);
		await expect(app.orchestrator.commitStep('CRMCN-1234', 1)).rejects.toMatchObject({ code: 'STEP_NOT_CHECKED' });
		await app.orchestrator.addStepScope('CRMCN-1234', 1, [], ['git status --short']);
		await app.orchestrator.executeStep('CRMCN-1234', 1);
		await expect(app.orchestrator.commitStep('CRMCN-1234', 2)).rejects.toMatchObject({
			code: 'STEP_NOT_CHECKED',
		});
		expect((await app.orchestrator.resumeTask('CRMCN-1234')).nextAction).toBe('vibe commit CRMCN-1234 --step 1');

		await fs.appendFile(path.join(rootDir, 'README.md'), 'Changed after checks');
		await expect(app.orchestrator.commitStep('CRMCN-1234', 1)).rejects.toMatchObject({ code: 'STEP_NOT_CHECKED' });
		expect((await app.orchestrator.resumeTask('CRMCN-1234')).nextAction).toBe('vibe code CRMCN-1234 --step 1');
		await app.orchestrator.executeStep('CRMCN-1234', 1);
		await app.orchestrator.addStepScope('CRMCN-1234', 1, [], ['node -e "process.exit(1)"']);
		await expect(app.orchestrator.commitStep('CRMCN-1234', 1)).rejects.toMatchObject({ code: 'STEP_NOT_CHECKED' });
		expect(run('git', ['diff', '--cached', '--name-only'], rootDir)).toBe('');
		await app.orchestrator.addStepScope('CRMCN-1234', 1, ['README.md'], ['git diff --check']);
		await app.orchestrator.executeStep('CRMCN-1234', 1);
		const commit = await app.orchestrator.commitStep('CRMCN-1234', 1);
		expect(commit.message).toMatch(/^feat\(CRMCN-1234\): /);
		expect(run('git', ['log', '-1', '--pretty=%s'], rootDir)).toBe(commit.message);

		await expect(app.orchestrator.generatePlan('CRMCN-1234')).rejects.toThrow(/already committed/);
		await expect(app.orchestrator.verifyTask('CRMCN-1234')).rejects.toThrow(/not committed/);
		await expect(app.orchestrator.preparePR('CRMCN-1234')).rejects.toThrow(/not committed/);
		expect(await fs.pathExists(path.join(stateRoot, 'tasks/CRMCN-1234/reports/pr.md'))).toBe(false);

		const resume = await app.orchestrator.resumeTask('CRMCN-1234');
		expect(resume.pendingSteps).toContain(2);
		expect(resume.nextAction).toContain('vibe code CRMCN-1234 --step 2');
	});

	it('validates check commands, guides out-of-scope commits, and verifies only branch files', async () => {
		const rootDir = await createTempDir('vibe-workflow-guards-');
		const stateBaseDir = await useTempStateRoot();
		const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
		const argsFile = path.join(stateRoot, 'verify-args.txt');
		await fs.writeJson(path.join(rootDir, 'package.json'), { scripts: { lint: 'echo ok' } });
		await initGitRepo(rootDir);
		await fs.ensureDir(stateRoot);
		await fs.writeJson(path.join(stateRoot, 'config.json'), {
			verify: {
				stepCommands: ['git status --short'],
				taskCommands: [
					`node -e "require('fs').writeFileSync(process.argv[1], process.argv.slice(2).join(','))" '${argsFile}' {files}`,
				],
			},
		});
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-66');

		await expect(
			app.orchestrator.generatePlan('CRMCN-66', {
				draft: { steps: [{ title: 'A', expectedFiles: ['src/a/a.ts'], verifyCommands: ['pnpm nope'] }] },
			})
		).rejects.toMatchObject({ code: 'PLAN_INVALID' });

		await app.orchestrator.generatePlan('CRMCN-66', {
			draft: {
				steps: [
					{ title: 'A', expectedFiles: ['src/a/a.ts'], verifyCommands: ['pnpm lint'] },
					{ title: 'B', expectedFiles: ['src/b/b.ts'] },
				],
			},
		});
		let review = await app.orchestrator.reviewPlan('CRMCN-66');
		for (let n = 0; !review.review.approved && n < 3; n++) {
			if (review.review.needsDecision) await confirmPending(app, 'CRMCN-66');
			review = await app.orchestrator.reviewPlan('CRMCN-66');
		}

		await expect(app.orchestrator.addStepScope('CRMCN-66', 1, [], ['pnpm nope'])).rejects.toMatchObject({
			code: 'PLAN_INVALID',
		});
		const rescoped = await app.orchestrator.addStepScope('CRMCN-66', 1, [], ['node -e "process.exit(0)"']);
		expect(rescoped.verifyCommands).toEqual(['node -e "process.exit(0)"']);

		await fs.outputFile(path.join(rootDir, 'src/a/a.ts'), 'export const a = 1;\n');
		await fs.outputFile(path.join(rootDir, 'src/other/x.ts'), 'export const x = 1;\n');
		await app.orchestrator.executeStep('CRMCN-66', 1);
		const outOfScope = app.orchestrator.commitStep('CRMCN-66', 1);
		await expect(outOfScope).rejects.toMatchObject({ code: 'DIFF_OUT_OF_SCOPE' });
		await expect(outOfScope).rejects.toThrow("vibe scope CRMCN-66 --step 1 --file 'src/other/x.ts'");
		expect(run('git', ['diff', '--cached', '--name-only'], rootDir)).toBe('');

		await fs.remove(path.join(rootDir, 'src/other'));
		await expect(app.orchestrator.commitStep('CRMCN-66', 1)).rejects.toMatchObject({ code: 'STEP_NOT_CHECKED' });
		await app.orchestrator.executeStep('CRMCN-66', 1);
		await app.orchestrator.commitStep('CRMCN-66', 1);
		await fs.outputFile(path.join(rootDir, 'src/b/b.ts'), 'export const b = 1;\n');
		await app.orchestrator.executeStep('CRMCN-66', 2);
		await app.orchestrator.commitStep('CRMCN-66', 2);

		await app.orchestrator.verifyTask('CRMCN-66');
		expect((await fs.readFile(argsFile, 'utf8')).split(',').sort()).toEqual(['src/a/a.ts', 'src/b/b.ts']);
	});

	it('creates the task branch from the current branch by default', async () => {
		const rootDir = await createTempDir('vibe-workflow-branch-base-');
		await useTempStateRoot();
		await initGitRepo(rootDir);
		run('git', ['checkout', '-b', 'epic/CRMCN-11269'], rootDir);

		const app = await createApp(rootDir);
		const start = await app.orchestrator.startTask('CRMCN-5678');

		expect(start.initialBranch).toBe('epic/CRMCN-11269');
		expect(start.baseBranch).toBe('epic/CRMCN-11269');
		expect(start.currentBranch).toBe('feat/CRMCN-5678');
		expect(run('git', ['branch', '--show-current'], rootDir)).toBe('feat/CRMCN-5678');
	});

	it('accepts a configured Jira prefix and records the write target', async () => {
		const rootDir = await createTempDir('vibe-workflow-prefix-');
		const stateBaseDir = await useTempStateRoot();
		const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
		await initGitRepo(rootDir);
		await fs.ensureDir(stateRoot);
		await fs.writeJson(path.join(stateRoot, 'config.json'), {
			jira: { allowedPrefixes: ['PJ'] },
		});

		const app = await createApp(rootDir);
		const start = await app.orchestrator.startTask('PJ-914');
		expect(start.branch).toBe('feat/PJ-914');
		expect(start.targetRoot).toBe(rootDir);
		expect(start.confirmation).toContain('Target repository:');
	});

	it('refuses a migration until the target repository is confirmed', async () => {
		const rootDir = await createTempDir('vibe-workflow-migration-');
		await useTempStateRoot();
		await initGitRepo(rootDir);
		process.env.VIBE_JIRA_FIXTURES = JSON.stringify({
			'CRMCN-9001': {
				key: 'CRMCN-9001',
				summary: '把旧项目功能迁移到 Jungle',
				acceptanceCriteria: ['行为保持一致'],
				labels: [],
				links: [],
			},
		});

		const app = await createApp(rootDir);
		await expect(app.orchestrator.startTask('CRMCN-9001')).rejects.toThrow(/confirm-target/);
		expect(run('git', ['branch', '--show-current'], rootDir)).toBe('main');

		const start = await app.orchestrator.startTask('CRMCN-9001', {
			confirmTarget: true,
			sourceRoot: '/tmp/staff',
		});
		expect(start.sourceRoot).toBe('/tmp/staff');
		expect(start.confirmation).toContain('/tmp/staff');
	});

	it('imports a plan file and keeps its decisions when the plan is regenerated', async () => {
		const rootDir = await createTempDir('vibe-workflow-import-');
		await useTempStateRoot();
		await initGitRepo(rootDir);
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-77');

		const decisions = [{ question: 'Keep the old route?', answer: 'Yes' }];
		const imported = await app.orchestrator.generatePlan('CRMCN-77', {
			draft: {
				summary: 'Imported',
				decisions,
				steps: [{ title: 'Update readme', expectedFiles: ['README.md'] }],
			},
		});
		expect(imported.plan.steps).toHaveLength(1);
		expect(imported.plan.decisions).toEqual(decisions);
		expect(await fs.readFile(imported.reportPath, 'utf8')).toContain('Keep the old route?');

		const regenerated = await app.orchestrator.generatePlan('CRMCN-77');
		expect(regenerated.plan.decisions).toEqual(decisions);
	});

	it('writes role briefs with the step, decisions, notes, and matched rules', async () => {
		const rootDir = await createTempDir('vibe-workflow-brief-');
		await useTempStateRoot();
		await initGitRepo(rootDir);
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-55');
		await app.orchestrator.generatePlan('CRMCN-55', {
			draft: {
				decisions: [{ question: 'Keep pagination?', answer: 'Yes' }],
				steps: [
					{ title: 'Edit list view', expectedFiles: ['src/views/list.vue'] },
					{ title: 'Add api', expectedFiles: ['src/api/list.ts'] },
				],
			},
		});
		const rulesDir = path.join(rootDir, '.cursor', 'rules');
		await fs.ensureDir(rulesDir);
		await fs.writeFile(
			path.join(rulesDir, 'tailwind.mdc'),
			"---\ndescription: Tailwind\nglobs: ['**/*.vue']\n---\n\nUse design tokens.\n",
			'utf8'
		);

		const coding = await app.orchestrator.buildBrief('CRMCN-55', {
			role: 'coding',
			stepId: 1,
			notes: ['Match the TMGM portal first'],
		});
		const content = await fs.readFile(coding.reportPath, 'utf8');
		expect(path.basename(coding.reportPath)).toBe('step-1-coding-brief.md');
		expect(coding.appliedRules).toEqual(['.cursor/rules/tailwind.mdc']);
		expect(content).toContain('vibe code CRMCN-55 --step 1');
		expect(content).toContain('Use design tokens.');
		expect(content).toContain('Keep pagination?');
		expect(content).toContain('Match the TMGM portal first');
		expect(content).not.toContain('Step 2: Add api');

		const branch = await app.orchestrator.buildBrief('CRMCN-55', { role: 'branch-review' });
		const branchContent = await fs.readFile(branch.reportPath, 'utf8');
		expect(path.basename(branch.reportPath)).toBe('branch-review-brief.md');
		expect(branchContent).toContain('git diff main...HEAD');
		expect(branchContent).toContain('Step 2: Add api');

		await expect(app.orchestrator.buildBrief('CRMCN-55', { role: 'coding' })).rejects.toMatchObject({
			code: 'STEP_NOT_FOUND',
		});
	});

	it('keeps handoff notes in the task log and withholds lessons until approved', async () => {
		const rootDir = await createTempDir('vibe-workflow-memory-');
		const stateBaseDir = await useTempStateRoot();
		const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
		await initGitRepo(rootDir);
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-56');
		await app.orchestrator.generatePlan('CRMCN-56', {
			draft: {
				decisions: [{ question: 'Keep pagination?', answer: 'Yes' }],
				steps: [{ title: 'Edit list', expectedFiles: ['README.md'] }],
			},
		});

		const handoff = await app.orchestrator.recordHandoff('CRMCN-56', 1, 'Edited the list view.');
		expect(handoff.logPath.endsWith(path.join('tasks', 'CRMCN-56', 'logs', 'handoff.md'))).toBe(true);
		expect(run('git', ['status', '--short'], rootDir)).toBe('');

		const before = await fs.readFile(
			(await app.orchestrator.buildBrief('CRMCN-56', { role: 'coding', stepId: 1 })).reportPath,
			'utf8'
		);
		expect(before).toContain('Edited the list view.');
		expect(before).toContain('Shared conventions');
		expect(before).not.toContain('Keep pagination? → Yes');

		await expect(app.orchestrator.learnTask('CRMCN-56')).rejects.toMatchObject({ code: 'TASK_NOT_VERIFIED' });

		const progress = await app.taskStore.loadProgress('CRMCN-56');
		if (!progress) {
			throw new Error('missing progress');
		}
		progress.status = 'pr_ready';

		const plan = await app.taskStore.loadPlan('CRMCN-56');
		if (!plan) {
			throw new Error('missing plan');
		}
		commitOpenSteps(rootDir, plan, progress);
		await app.taskStore.saveProgress('CRMCN-56', progress);

		const retro = await app.orchestrator.retroTask('CRMCN-56');
		expect(await fs.readFile(retro.reportPath, 'utf8')).toContain('Retrospective · CRMCN-56');
		expect(await app.orchestrator.listLessons()).toEqual([]);
		const learned = await app.orchestrator.learnTask('CRMCN-56');
		expect(learned.created).toBeGreaterThan(0);
		const decision = learned.pending.find((lesson) => lesson.text.includes('Keep pagination?'));
		expect(decision?.status).toBe('pending');
		expect(decision?.scope).toBe(workspaceId(rootDir));
		expect(await fs.pathExists(path.join(stateBaseDir, 'lessons.json'))).toBe(true);
		expect(await fs.pathExists(path.join(stateRoot, 'lessons.json'))).toBe(false);
		expect(await fs.pathExists(path.join(rootDir, 'lessons.json'))).toBe(false);

		if (!decision) {
			throw new Error('missing decision lesson');
		}
		await expect(app.orchestrator.setLessonStatus(decision.id, 'approved')).rejects.toThrow('distill');
		const lessonsFile = path.join(stateBaseDir, 'lessons.json');
		const lessonsData = await fs.readJson(lessonsFile);
		expect(lessonsData.lessons.find((row: { id: string }) => row.id === decision.id).status).toBe('pending');
		lessonsData.lessons.push({ ...decision, id: 'historical-approved', status: 'approved' });
		await fs.writeJson(lessonsFile, lessonsData);
		const after = await fs.readFile(
			(await app.orchestrator.buildBrief('CRMCN-56', { role: 'coding', stepId: 1 })).reportPath,
			'utf8'
		);
		expect(after).toContain('Keep pagination? → Yes');

		// a lesson approved in a different workspace must not leak into this brief
		lessonsData.lessons.push({
			id: 'other-workspace-lesson',
			kind: 'decision',
			text: 'OTHER_WORKSPACE_ONLY_RULE',
			status: 'approved',
			scope: 'some-other-workspace',
			evidence: [],
		});
		await fs.writeJson(lessonsFile, lessonsData, { spaces: 2 });
		const scopedBrief = await fs.readFile(
			(await app.orchestrator.buildBrief('CRMCN-56', { role: 'coding', stepId: 1 })).reportPath,
			'utf8'
		);
		expect(scopedBrief).not.toContain('OTHER_WORKSPACE_ONLY_RULE');

		const repeated = await app.orchestrator.learnTask('CRMCN-56');
		expect(repeated.created).toBe(0);
	});

	it('stops a step when verification fails and can extend scope before commit', async () => {
		const rootDir = await createTempDir('vibe-workflow-verify-');
		await useTempStateRoot();
		await initGitRepo(rootDir);
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-42');
		await app.orchestrator.generatePlan('CRMCN-42');
		const scoped = await app.orchestrator.addStepScope('CRMCN-42', 1, ['src/router/routes.tsx']);
		expect(scoped.expectedFiles).toContain('src/router/routes.tsx');

		let review = await app.orchestrator.reviewPlan('CRMCN-42');
		if (!review.review.approved) {
			await app.orchestrator.reviewPlan('CRMCN-42');
			review = await app.orchestrator.reviewPlan('CRMCN-42');
		}
		if (review.review.needsDecision) {
			await confirmPending(app, 'CRMCN-42');
			review = await app.orchestrator.reviewPlan('CRMCN-42');
		}
		expect(review.review.approved).toBe(true);

		const plan = await app.taskStore.loadPlan('CRMCN-42');
		if (!plan) {
			throw new Error('missing plan');
		}
		const step = plan.steps[0];
		if (!step) {
			throw new Error('missing step');
		}
		step.verifyCommands = ['node -e "process.exit(1)"'];
		await app.taskStore.savePlan('CRMCN-42', plan);

		await expect(app.orchestrator.executeStep('CRMCN-42', 1)).rejects.toThrow(/verification failed/);
		const progress = await app.taskStore.loadProgress('CRMCN-42');
		expect(progress?.status).toBe('failed');
		expect(run('git', ['log', '-1', '--pretty=%s'], rootDir)).toBe('chore: initial');
	});

	it('appends a fix step after task verification fails', async () => {
		const rootDir = await createTempDir('vibe-workflow-fix-');
		const stateBaseDir = await useTempStateRoot();
		const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
		await initGitRepo(rootDir);
		await fs.ensureDir(stateRoot);
		await fs.writeJson(path.join(stateRoot, 'config.json'), {
			verify: { stepCommands: ['git status --short'], taskCommands: ['node -e "process.exit(1)"'] },
		});
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-88');
		await app.orchestrator.generatePlan('CRMCN-88');

		await expect(app.orchestrator.addFixStep('CRMCN-88', 'too early', ['README.md'])).rejects.toThrow(
			/not committed yet/
		);

		const plan = await app.taskStore.loadPlan('CRMCN-88');
		if (!plan) {
			throw new Error('missing plan');
		}
		const progress = await app.taskStore.loadProgress('CRMCN-88');
		if (!progress) {
			throw new Error('missing progress');
		}
		commitOpenSteps(rootDir, plan, progress);
		await app.taskStore.saveProgress('CRMCN-88', { ...progress, status: 'coding' });
		app.config.verify.taskCommands = ['pnpm test'];
		await expect(app.orchestrator.verifyTask('CRMCN-88')).rejects.toThrow(/no applicable checks/);
		await expect(app.orchestrator.preparePR('CRMCN-88')).rejects.toThrow(/not pr_ready/);
		app.config.verify.taskCommands = ['node -e "process.exit(1)"'];
		await expect(app.orchestrator.verifyTask('CRMCN-88')).rejects.toThrow(/verification failed/);

		const fix = await app.orchestrator.addFixStep('CRMCN-88', 'restore lint', ['README.md']);
		expect(fix.stepId).toBe(plan.steps.length + 1);
		expect(fix.commitMessage).toBe('fix(CRMCN-88): restore lint');
		expect(fix.nextAction).toBe(`vibe code CRMCN-88 --step ${fix.stepId}`);
		expect((await app.taskStore.loadProgress('CRMCN-88'))?.status).toBe('plan_approved');

		await app.orchestrator.executeStep('CRMCN-88', fix.stepId);
		await fs.appendFile(path.join(rootDir, 'README.md'), 'fix\n', 'utf8');
		const review = await app.orchestrator.reviewCode('CRMCN-88', fix.stepId);
		expect(review.review.passed).toBe(true);
		await expect(app.orchestrator.commitStep('CRMCN-88', fix.stepId)).rejects.toMatchObject({
			code: 'STEP_NOT_CHECKED',
		});
		await app.orchestrator.executeStep('CRMCN-88', fix.stepId);
		await app.orchestrator.commitStep('CRMCN-88', fix.stepId);
		expect(run('git', ['log', '-1', '--pretty=%s'], rootDir)).toBe('fix(CRMCN-88): restore lint');
		await expect(app.orchestrator.preparePR('CRMCN-88')).rejects.toThrow(/not pr_ready/);
	});

	it('drafts a PR only after every step is committed and verified', async () => {
		const rootDir = await createTempDir('vibe-workflow-pr-');
		const stateBaseDir = await useTempStateRoot();
		const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
		await initGitRepo(rootDir);
		await fs.ensureDir(stateRoot);
		await fs.writeJson(path.join(stateRoot, 'config.json'), {
			verify: { stepCommands: [], taskCommands: ['node -e "process.exit(0)"'] },
		});
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-99');
		await app.orchestrator.generatePlan('CRMCN-99');

		const plan = await app.taskStore.loadPlan('CRMCN-99');
		const progress = await app.taskStore.loadProgress('CRMCN-99');
		if (!plan || !progress) {
			throw new Error('missing state');
		}
		commitOpenSteps(rootDir, plan, progress);
		await app.taskStore.saveProgress('CRMCN-99', { ...progress, status: 'coding' });
		await expect(app.orchestrator.preparePR('CRMCN-99')).rejects.toThrow(/not pr_ready/);

		await app.orchestrator.verifyTask('CRMCN-99');
		const pr = await app.orchestrator.preparePR('CRMCN-99');
		expect(pr.content).toContain('CRMCN-99');
		expect(pr.content).toContain('Human code review (optional)');
		expect(pr.humanReview?.length).toBeGreaterThan(0);
		expect(pr.content).toContain('vibe fix CRMCN-99');
		expect(pr.content).toContain('This PR draft was generated with vibe-cli AI assistance.');
		expect(await fs.pathExists(path.join(stateRoot, 'tasks/CRMCN-99/reports/pr.md'))).toBe(true);
		const fix = await app.orchestrator.addFixStep('CRMCN-99', 'handle empty input', ['README.md']);
		expect(fix.stepId).toBe(plan.steps.length + 1);
		await expect(app.orchestrator.preparePR('CRMCN-99')).rejects.toThrow(/not committed/);
	});

	it('rebuilds task state from commits on the feature branch', async () => {
		const rootDir = await createTempDir('vibe-workflow-adopt-');
		const stateBaseDir = await useTempStateRoot();
		const stateRoot = resolveWorkspaceStateDir(rootDir, stateBaseDir);
		await initGitRepo(rootDir);
		const app = await createApp(rootDir);
		await app.orchestrator.startTask('CRMCN-77');
		run('git', ['commit', '--allow-empty', '-m', 'feat(CRMCN-77): recover dashboard'], rootDir);
		await fs.remove(path.join(stateRoot, 'tasks', 'CRMCN-77'));

		const adopted = await app.orchestrator.adoptTask('CRMCN-77');
		expect(adopted.status).toBe('verifying');
		expect(adopted.commits).toHaveLength(1);
		expect(adopted.nextAction).toContain('vibe verify CRMCN-77');

		const aborted = await app.orchestrator.abortTask('CRMCN-77');
		expect(aborted.commits).toHaveLength(1);
		expect(run('git', ['branch', '--show-current'], rootDir)).toBe('feat/CRMCN-77');
	});
});
