import path from 'node:path';
import {
	detailSchema,
	keySchema,
	overviewSchema,
	overviewTaskSchema,
	type Summary,
	type Task,
} from '../../contracts/dashboard.js';
import { createQueryApp } from '../../core/create-app.js';
import { workspaceId } from '../../core/shared/state-paths.js';
import { humanReviewItems } from '../../core/templates/human-review.js';
import { inventory, readArtifact, redact } from './files.js';
import { taskWorkspaces } from './task-workspaces.js';

import { acceptanceDetails } from './dashboard/acceptance.js';
import { activityReader } from './dashboard/activity.js';
import { addScreenshotLinks, taskArtifacts } from './dashboard/artifacts.js';
import { decisionDetails, localRecords, planDetails, taskScores } from './dashboard/presentation.js';
import { taskGuidance, taskStatus } from './dashboard/status.js';

class SnapshotChanged extends Error {}

export async function dashboardQueries(root: string, approvalsEnabled = false, feedbackEnabled = false) {
	const app = await createQueryApp(root);
	const { taskStore, orchestrator } = app;
	const { readActivity, canonicalTasks, tasksDir, run } = activityReader(root, app);
	async function snapshot(key: string) {
		const taskData = await readActivity(key);
		const { dir, files, p, plan, issue, runId } = taskData;
		const { attempts, role, timeline, committed, dispatched } = taskData;
		const { matrix, acceptance } = acceptanceDetails(taskData, feedbackEnabled);
		const { displayStatus: phase, blocker } = await taskStatus(orchestrator.portable, taskData, acceptance);
		const { displayStatus, nextAction, actionKind } = await taskGuidance(orchestrator, taskData, phase);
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
	return { get, fresh, overview, projectTasks, tasksDir, run };
}
