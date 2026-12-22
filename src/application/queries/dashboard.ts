import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
	detailSchema,
	keySchema,
	overviewSchema,
	overviewTaskSchema,
	type Summary,
	type Task,
} from '../../contracts/dashboard.js';
import { pendingDecision } from '../../core/approval/decision.js';
import { renderSpec } from '../../core/contracts/task-spec.js';
import { createQueryApp } from '../../core/create-app.js';
import { acceptanceMapping, repairFiles } from '../../core/portable/acceptance.js';
import { hash } from '../../core/portable/artifacts.js';
import { checkScreenshotFiles } from '../../core/portable/screenshots.js';
import { workspaceId } from '../../core/shared/state-paths.js';
import type { AcceptanceFeedback, ExecutionPlan, ProgressState, TaskStatus } from '../../core/shared/types.js';
import { readUsage } from '../../core/state/host-usage.js';
import { humanReviewItems } from '../../core/templates/human-review.js';
import { attemptsFor } from './attempts.js';
import { directory, inventory, readArtifact, redact, types } from './files.js';
import { taskWorkspaces } from './task-workspaces.js';
import { taskTodos, todoFile } from './todos.js';

class SnapshotChanged extends Error {}

const phases: Record<TaskStatus, Summary['displayStatus']> = {
	initialized: 'Planning',
	context_ready: 'Planning',
	planned: 'Reviewing',
	reviewing: 'Reviewing',
	plan_approved: 'Developing',
	coding: 'Developing',
	code_review: 'Reviewing',
	verifying: 'Verifying',
	pr_ready: 'Ready',
	failed: 'Blocked',
	aborted: 'Aborted',
};

function taskTimeline(p: ProgressState) {
	const timeline: Task['timeline'] = (p.statusHistory ?? []).map((h) => ({
		at: h.at,
		label: h.status === 'failed' ? '检查失败 · failed' : h.status,
	}));
	for (const { at, value } of p.human?.approvals ?? []) timeline.push({ at, label: '人工确认 · ' + value.stage });
	for (const change of p.human?.changes ?? []) {
		timeline.push({ at: change.at, label: '要求调整 · ' + change.stage });
		if (change.revisedAt) timeline.push({ at: change.revisedAt, label: '已修订方案 · ' + change.stage });
	}
	return timeline;
}

function taskArtifacts(
	key: string,
	runId: string | null,
	files: ReadonlyMap<string, string>,
	attempts: Task['attempts'],
	displayStatus: Summary['displayStatus']
) {
	const artifacts: Task['artifacts'] = [];
	const available = new Map<string, string>();
	for (const [name, identity] of files) {
		const type = types[path.extname(name).toLowerCase()];
		if (!type) continue;
		const attempt = attempts.find((a) => name.startsWith('attempts/' + a.id + '/') && a.acceptedAt);
		if (!(
			name.startsWith('reports/') ||
			name.startsWith('screenshots/') ||
			name.startsWith('evidence/') ||
			(attempt &&
				(/\/(accepted-report|acceptance|branch-review-evidence)\.md$/.test(name) || type.startsWith('image/')))
		))
			continue;
		if (name === 'reports/pr.md' && displayStatus !== 'Ready') continue;
		const id = hash(JSON.stringify([key, runId, name, identity]));
		available.set(id, name);
		artifacts.push({ id, name, type });
	}
	return { artifacts, available };
}

function decisionDetails(
	p: ProgressState,
	pending: ReturnType<typeof pendingDecision>,
	approvalsEnabled: boolean,
	dispatched: boolean,
	committed: number
) {
	const canApprove = approvalsEnabled && pending?.digest && !dispatched;
	const canRevise = !committed && ['planned', 'reviewing', 'plan_approved', 'failed', 'coding'].includes(p.status);
	const change = p.human?.changes?.at(-1);
	let instruction = '请在宿主对话中回复本次决策，由宿主记录并继续。';
	if (canApprove) instruction = '在此提交理由，然后在启动工作台的终端确认。';
	else if (change && !change.revisedAt) instruction = '已要求调整，等待负责人修订计划后重新评审。';
	else if (!pending?.digest) instruction = '请先澄清问题，再更新规格和计划。';
	else if (dispatched) instruction = '请等待当前派发结束后再确认。';

	return {
		availableActions: canApprove ? (canRevise ? ['approve', 'request-changes'] : ['approve']) : [],
		pendingDecision: pending && {
			...pending,
			instruction,
		},
	};
}

function planDetails(plan: ExecutionPlan) {
	const steps = plan.steps ?? [];
	return {
		summary: plan.summary,
		spec: renderSpec(plan.spec && { ...plan.spec, deviations: undefined }, 'zh-CN'),
		risks: plan.risks ?? [],
		steps,
		choices: [
			...(plan.assumptions ?? []),
			...(plan.decisions ?? []).map((d) => d.question + ' → ' + d.answer),
			...(plan.requirementRevisions ?? []).map((d) => d.decision + ' · ' + d.rationale),
		],
		scope: [
			...new Set([
				...steps.flatMap((s) => s.expectedFiles),
				...(plan.sharedImpacts ?? []).flatMap((i) => [i.interface, ...i.affectedCallers]),
			]),
		],
	};
}

function feedbackState(
	feedback: AcceptanceFeedback,
	fixes: ProgressState['fixes'],
	steps: ExecutionPlan['steps'],
	acceptanceId: string,
	reviewed: boolean,
	passed: boolean
) {
	const { fix } = feedback;
	if (!fix) return 'open';
	const step = steps.find((s) => s.id === fix.stepId && s.acceptanceIds?.includes(acceptanceId));
	if (fix.fixId ? !fixes?.some((f) => f.id === fix.fixId && f.sha) : step?.status !== 'committed') return 'coding';
	if (!reviewed) return 'review';
	return passed ? 'passed' : 'verify';
}

const screenshotLinks = z.array(
	z.object({
		criteria: z.array(z.string()).min(1),
		reference: z.string().startsWith('screenshots/'),
		observation: z.string().trim().min(1),
	})
);

export async function dashboardQueries(root: string, approvalsEnabled = false, feedbackEnabled = false) {
	const { taskStore, orchestrator, stateRoot } = await createQueryApp(root);
	const base = path.dirname(path.dirname(stateRoot));
	const tasksDir = path.join(stateRoot, 'tasks');
	const portable = orchestrator.portable;
	async function canonicalTasks() {
		const canonical = path.join(await realpath(base), path.relative(base, tasksDir));
		await directory(canonical);
		return canonical;
	}
	async function readTask(key: string) {
		keySchema.parse(key);
		const dir = path.join(await canonicalTasks(), key);
		const { files, revision: inventoryRevision } = await inventory(dir);
		const p = await taskStore.loadProgress(key);
		const plan = await taskStore.loadPlan(key);
		const issue = await taskStore.loadIssue(key);
		if (
			!p ||
			p.jiraKey !== key ||
			p.targetRoot !== root ||
			!Object.hasOwn(phases, p.status) ||
			issue?.key !== key ||
			(plan && plan.jiraKey !== key)
		)
			throw Error('Inconsistent identity');
		const revision = hash(JSON.stringify([inventoryRevision, p, plan, issue]));
		const runId = p.portable?.runId ?? p.runId ?? null;
		if ((p.portable || runId !== null) && (typeof runId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(runId)))
			throw Error('Invalid run');

		return { dir, files, inventoryRevision, p, plan, issue, revision, runId };
	}
	async function currentReceipts(key: string, eligible: boolean, attempts: Task['attempts'], warnings: string[]) {
		// Open steps invalidate delivery receipts even before a worker changes Git.
		const outcomes =
			eligible && attempts.some((a) => a.acceptedAt && (a.role === 'branch-review' || a.role === 'verify'))
				? await portable.currentOutcomes(key).catch(() => undefined)
				: undefined;
		const current = (kind: 'verify' | 'branch-review') => {
			const latest = attempts.find((a) => a.role === kind && a.acceptedAt);
			if (!latest) return;
			const result = outcomes?.[kind];
			for (const item of attempts)
				if (item.role === kind && item.acceptedAt) item.current = item.id === result?.attemptId;
			if (!result || result.role !== kind || !attempts.some((a) => a.current && a.role === kind)) {
				warnings.push(
					(kind === 'verify' ? '最终验证' : '分支评审') + '回执已过期或无法核实当前分支和快照，仅作历史记录。'
				);
				return;
			}
			return result;
		};
		const review = current('branch-review');
		const verification = current('verify');

		return { review, verification };
	}
	function acceptanceDetails(task: Activity) {
		const {
			trace,
			plan,
			steps,
			receipts: { review, verification },
			feedback,
		} = task;
		if (!trace || !plan) return { matrix: [], acceptance: null };
		const eligible = feedbackAllowed(task);
		const matrix = (acceptanceMapping(plan) ?? []).map((c) => {
			const branch = review?.acceptance?.find((a) => a.id === c.id);
			const final = review?.verdict === 'pass' ? verification?.acceptance?.find((a) => a.id === c.id) : undefined;
			const attemptId = final ? verification?.attemptId : branch ? review?.attemptId : undefined;
			const canFeedback = eligible && !!attemptId;
			const scope = canFeedback ? repairFiles(plan, c.id) : [];
			return {
				...c,
				review: branch,
				verification: final,
				attemptId,
				canFeedback,
				repairFiles: scope,
				feedback: feedback
					.filter((f) => f.acceptanceId === c.id)
					.map((f) => {
						return {
							id: f.request.requestId,
							reason: f.reason,
							author: f.author,
							at: f.at,
							attemptId: f.attemptId,
							stepId: f.fix?.stepId,
							fixId: f.fix?.fixId,
							canFix: canFeedback && !f.fix && scope.length > 0,
							state: feedbackState(
								f,
								task.p.fixes,
								steps,
								c.id,
								branch?.status === 'covered' && review?.verdict === 'pass',
								final?.status === 'passed'
							),
						};
					}),
			};
		});
		const count = (status: string) => matrix.filter((c) => c.verification?.status === status).length;
		const acceptance = matrix.length
			? {
					total: matrix.length,
					passed: count('passed'),
					failed: count('failed'),
					blocked: count('blocked'),
					notCovered: count('not-covered'),
				}
			: null;

		return { matrix, acceptance };
	}
	function taskFeedback(p: ProgressState, runId: string | null, timeline: Task['timeline']) {
		const feedback = (p.acceptanceFeedback ?? []).filter((f) => f.runId === runId);
		for (const item of feedback) {
			timeline.push({ at: item.at, label: '验收反馈 · ' + item.acceptanceId });
			if (item.fix)
				timeline.push({
					at: item.fix.at,
					label: '追加 Fix · ' + item.acceptanceId + ' · ' + (item.fix.fixId ?? 'Step ' + item.fix.stepId),
				});
		}

		return feedback;
	}
	function latestFailure(attempts: Task['attempts'], p: ProgressState) {
		const last = attempts[0];
		return last &&
			last.current !== false &&
			['blocked', 'fail'].includes(last.verdict ?? '') &&
			last.acceptedAt &&
			last.acceptedAt >= (p.statusHistory?.at(-1)?.at ?? '')
			? last
			: undefined;
	}
	async function readActivity(key: string) {
		const taskData = await readTask(key);
		const { dir, files, p, plan, runId } = taskData;
		const timeline = taskTimeline(p);
		const activity = await attemptsFor(dir, files, key, p.portable?.runId ?? null, timeline);
		const pending = pendingDecision(p, plan);
		const steps = plan?.steps ?? [];
		const committed = steps.filter((s) => s.status === 'committed').length;
		const warnings: string[] = [];
		if (!runId) warnings.push('历史任务没有运行 ID，仅显示已记录的信息。');

		const { attempts, role } = activity;
		const complete = committed === steps.length;
		const receipts = await currentReceipts(key, !!p.portable && complete, attempts, warnings);

		const trace = !!(p.portable || plan?.spec?.verificationMethods);
		const dispatched = !!role || files.has('active-dispatch.json');
		const feedback = taskFeedback(p, runId, timeline);

		return {
			...taskData,
			...activity,
			key,
			timeline,
			pending,
			steps,
			committed,
			complete,
			warnings,
			receipts,
			trace,
			dispatched,
			feedback,
		};
	}
	type Activity = Awaited<ReturnType<typeof readActivity>>;
	function feedbackAllowed({ p, pending, dispatched, steps, complete }: Activity) {
		return !!(
			feedbackEnabled &&
			p.portable &&
			!pending &&
			!dispatched &&
			steps.length &&
			complete &&
			['coding', 'failed', 'pr_ready', 'verifying', 'plan_approved'].includes(p.status)
		);
	}
	async function deliveryReady(
		{ key, p, plan, complete, receipts, trace }: Activity,
		acceptance: Task['acceptance']
	) {
		const idle = await portable.ensureIdle(key).then(
			() => true,
			() => false
		);
		if (!plan || !complete || !idle) return false;
		if (p.portable && (receipts.review?.verdict !== 'pass' || receipts.verification?.verdict !== 'pass'))
			return false;
		return !trace || (!!acceptance && acceptance.total === acceptance.passed);
	}
	async function taskStatus(task: Activity, acceptance: Task['acceptance']) {
		const { p, pending, role, attempts } = task;
		let displayStatus = phases[p.status];
		let blocker = p.status === 'failed' ? p.lastError || '执行失败，请检查任务日志。' : undefined;
		if (pending) displayStatus = 'Awaiting Decision';
		else if (p.status === 'pr_ready') {
			if (!(await deliveryReady(task, acceptance))) {
				displayStatus = 'Blocked';
				blocker = '交付条件尚未满足，请检查未完成步骤、活跃派发和当前快照的评审及验证回执。';
			}
		} else if (p.status !== 'aborted' && !blocker) {
			if (role?.endsWith('review')) displayStatus = 'Reviewing';
			else if (role === 'verify') displayStatus = 'Verifying';
			else if (!role) {
				const last = p.fixes?.some((f) => !f.sha) ? undefined : latestFailure(attempts, p);
				if (last) {
					displayStatus = 'Blocked';
					blocker = last.notes[0] ?? (last.verdict === 'blocked' ? '当前阶段受阻' : '当前阶段未通过');
				}
			}
		}

		return { displayStatus, blocker };
	}
	function developmentPhase({ p, role, complete }: Activity, action?: string): Summary['displayStatus'] {
		if (p.portable && !role && complete) {
			if (action === 'branch-review') return 'Reviewing';
			if (action === 'verify') return 'Verifying';
		}
		return 'Developing';
	}
	async function taskGuidance(task: Activity, displayStatus: Summary['displayStatus']) {
		const { key, p, role, pending } = task;
		const guidance =
			displayStatus === 'Ready'
				? { actionKind: 'pr', nextAction: 'vibe pr ' + key }
				: await orchestrator.resumeTask(key).catch(() => undefined);
		let nextAction = guidance?.nextAction;
		if (!nextAction || (p.status === 'failed' && !p.portable)) nextAction = 'vibe resume ' + key;
		if (role && p.status !== 'aborted' && !pending)
			nextAction = '等待当前角色提交回执，使用 vibe resume ' + key + ' 查看派发详情。';
		if (displayStatus === 'Developing') displayStatus = developmentPhase(task, guidance?.actionKind);
		if (displayStatus === 'Blocked' && guidance?.actionKind === 'pr') nextAction = 'vibe resume ' + key;

		return { displayStatus, nextAction, actionKind: guidance?.actionKind };
	}
	function taskScores(p: ProgressState) {
		const scores = [];
		if (p.lastUncertaintyScore !== undefined) scores.push('计划评审 · 不确定性评分 ' + p.lastUncertaintyScore);
		if (p.lastRiskScore !== undefined) scores.push('代码评审 · 风险评分 ' + p.lastRiskScore);

		return scores;
	}
	async function localRecords({ dir, runId, files, plan, deviations, warnings }: Activity) {
		const usage =
			runId && files.has('host-usage.json')
				? await readUsage(dir, runId).catch(() => {
						warnings.push('工具使用记录暂不可读。');
						return undefined;
					})
				: undefined;
		const todos = await taskTodos(dir, runId, plan?.spec, deviations, files.has(todoFile)).catch(() => {
			warnings.push('待办记录暂不可读，已暂停清单操作，请检查本机归档文件。');
			return [];
		});

		return { usage, todos };
	}
	async function addScreenshotLinks({ dir, files, receipts }: Activity, matrix: Task['matrix']) {
		const result = receipts.verification;
		if (result?.role !== 'verify' || !matrix.length) return;
		const name = 'attempts/' + result.attemptId + '/screenshot-links.json';
		if (!files.has(name)) return;
		const links = screenshotLinks.parse(JSON.parse(await readFile(path.join(dir, name), 'utf8')));
		await checkScreenshotFiles(
			path.dirname(path.join(dir, name)),
			result.jiraKey,
			new Set(links.map((link) => link.reference))
		);
		for (const item of matrix) {
			if (!item.verification) continue;
			const extra = links
				.filter((link) => link.criteria.includes(item.id))
				.map(({ reference, observation }) => ({
					kind: 'visual',
					reference,
					observation: '补充对照 · ' + observation,
				}));
			if (extra.length)
				item.verification = {
					...item.verification,
					evidence: [...(item.verification.evidence ?? []), ...extra],
				};
		}
	}

	async function snapshot(key: string) {
		const taskData = await readActivity(key);
		const { dir, files, p, plan, issue, runId } = taskData;
		const { attempts, role, timeline, committed, dispatched } = taskData;
		const { matrix, acceptance } = acceptanceDetails(taskData);
		const { displayStatus: phase, blocker } = await taskStatus(taskData, acceptance);
		const { displayStatus, nextAction, actionKind } = await taskGuidance(taskData, phase);
		const { artifacts, available } = taskArtifacts(key, runId, files, attempts, displayStatus);
		timeline.sort((a, b) => b.at.localeCompare(a.at));
		const decision = decisionDetails(p, taskData.pending, approvalsEnabled, dispatched, committed);

		const { usage, todos } = await localRecords(taskData);
		const parsed = detailSchema.parse({
			fixes: p.fixes,
			actionKind,
			todos,
			pendingTodos: todos.filter((item) => !item.completion).length,
			hosts: usage?.hosts,
			hostUsage: usage?.items,
			scores: taskScores(p),
			jiraKey: key,
			title: issue.summary,
			runId,
			status: p.status,
			profile: p.classification?.profile,
			displayStatus,
			revision: taskData.revision,
			steps: { total: taskData.steps.length, committed },
			acceptance,
			role,
			canDelete: !dispatched,
			blocker,
			nextAction,
			latest: timeline[0],
			...decision,
			description: issue.description ?? '',
			criteria: issue.acceptanceCriteria ?? [],
			branch: p.branch,
			currentStep: p.currentStep,
			plan: plan && planDetails(plan),
			timeline,
			attempts,
			reviews: attempts.filter((a) => a.role.endsWith('review')),
			matrix,
			artifacts,
			warnings: taskData.warnings,
			guidance:
				displayStatus === 'Ready' && plan
					? humanReviewItems(
							{ plan, progress: p, acceptance: taskData.receipts.verification?.acceptance },
							'zh-CN'
						)
					: [],
		});
		await addScreenshotLinks(taskData, parsed.matrix).catch(() =>
			parsed.warnings.push('补充截图对照无法核实，已隐藏。')
		);
		if ((await inventory(dir)).revision !== taskData.inventoryRevision) throw new SnapshotChanged();
		const task: Task = JSON.parse(JSON.stringify(parsed, (_k, v) => (typeof v === 'string' ? redact(v) : v)));
		return {
			task,
			async artifact(id: string) {
				const name = available.get(id);
				if (!name) throw Error('Unknown evidence');
				return readArtifact(dir, name, files.get(name)!);
			},
		};
	}
	// Only share in-flight reads. Mutations always validate a fresh snapshot under the write lock.
	const reading = new Map<string, ReturnType<typeof snapshot>>();
	async function fresh(key: string) {
		for (let attempt = 0; ; attempt++) {
			try {
				return await snapshot(key);
			} catch (error) {
				if (attempt >= 4 || (attempt > 0 && !(error instanceof SnapshotChanged))) throw error;
				await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
			}
		}
	}
	function get(key: string) {
		const current = reading.get(key);
		if (current) return current;
		const pending = fresh(key).finally(() => reading.delete(key));
		reading.set(key, pending);
		return pending;
	}
	async function projectTasks() {
		const tasks: Summary[] = [];
		const unreadable: string[] = [];
		const keys = await canonicalTasks().then(
			() => taskStore.listTaskKeys(),
			(error) => {
				if (error.code === 'ENOENT') return [];
				throw error;
			}
		);
		for (const key of keys) {
			if (!keySchema.safeParse(key).success) continue;
			try {
				tasks.push(
					overviewTaskSchema.parse({
						...(await get(key)).task,
						workspace: workspaceId(root),
						project: redact(path.basename(root)),
					})
				);
			} catch {
				unreadable.push(redact(path.basename(root)) + ' / ' + key);
			}
		}
		return { tasks, unreadable };
	}
	async function overview() {
		const { tasks, unreadable } = await projectTasks();
		for (const project of await taskWorkspaces()) {
			if (project.root === root) continue;
			try {
				const other = await dashboardQueries(project.root);
				const rows = await other.projectTasks();
				tasks.push(...rows.tasks);
				unreadable.push(...rows.unreadable);
			} catch {
				unreadable.push(redact(project.name));
			}
		}
		tasks.sort((a, b) => (b.latest?.at ?? '').localeCompare(a.latest?.at ?? ''));
		const count = (...states: Summary['displayStatus'][]) =>
			tasks.filter((t) => states.includes(t.displayStatus)).length;
		return overviewSchema.parse({
			workspace: workspaceId(root),
			approvalsEnabled,
			feedbackEnabled,
			name: path.basename(root),
			tasks,
			unreadable,
			counts: {
				running: count('Planning', 'Developing', 'Reviewing', 'Verifying'),
				pending: count('Awaiting Decision'),
				blocked: count('Blocked'),
				ready: count('Ready'),
			},
		});
	}
	async function run(key: string) {
		try {
			const dir = path.join(await canonicalTasks(), keySchema.parse(key));
			await directory(dir);
			const file = path.join(dir, 'progress.json');
			if ((await realpath(file)) !== file) return null;
			const progress = JSON.parse(await readFile(file, 'utf8'));
			const value = progress.portable?.runId ?? progress.runId;
			return typeof value === 'string' && /^[\w-]+$/.test(value) ? value : null;
		} catch {
			return null;
		}
	}
	return { get, fresh, overview, projectTasks, tasksDir, run };
}
