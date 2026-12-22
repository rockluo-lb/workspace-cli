import fs from 'fs-extra';
import path from 'node:path';
import { assertGroupId, decisionsForPlan, mergeDecisions, type GroupMember } from '../group/task-group.js';
import { AppError } from '../shared/errors.js';
import type { ExecutionPlan, GroupResult, ProgressState, TaskStatus } from '../shared/types.js';
import { archivePlanVersion } from './plan-state.js';
import { resumeTask } from './task-recovery.js';
import type { WorkflowServices } from './workflow-services.js';
import { requireProgress } from './workflow-state.js';

export function groupMember(services: WorkflowServices, progress: ProgressState): Omit<GroupMember, 'joinedAt'> {
	return {
		repository: path.basename(services.deps.rootDir),
		root: services.deps.rootDir,
		stateDir: services.deps.stateRoot,
		branch: progress.branch,
		...(progress.baseRef && { baseRef: progress.baseRef }),
	};
}

/**
 * Shares decisions both ways between this repository's plan and its group:
 * local answers are added to the group, and answers from other repositories fill unanswered questions here.
 */
export async function exchangeDecisions(
	services: WorkflowServices,
	jiraKey: string,
	groupId: string,
	plan: ExecutionPlan
) {
	const group = await services.groups.require(groupId);
	const { added, conflicts } = mergeDecisions(group, plan.decisions ?? [], path.basename(services.deps.rootDir));
	const { decisions, pulled } = decisionsForPlan(group, plan.decisions ?? []);
	plan.decisions = decisions;
	await services.groups.save(group);
	if (added + pulled > 0)
		await services.deps.taskStore.appendLog(
			jiraKey,
			'group.log',
			`Group ${groupId}: shared ${added} decision(s), received ${pulled}`
		);
	return { group, pushed: added, pulled, conflicts };
}

/** Puts an already started task into a cross-repository group for its ticket. */
export async function joinGroup(services: WorkflowServices, jiraKey: string, groupId: string): Promise<GroupResult> {
	assertGroupId(groupId);
	const progress = await requireProgress(services, jiraKey);
	if (progress.portable) await services.portable.ensureIdle(jiraKey);
	if (progress.group && progress.group !== groupId) {
		throw new AppError('GROUP_CONFLICT', `Task ${jiraKey} already belongs to group ${progress.group}.`);
	}
	await services.groups.join(groupId, jiraKey, groupMember(services, progress));
	await services.deps.taskStore.saveProgress(jiraKey, { ...progress, group: groupId });
	const moved = await services.productivity.moveEstimatesToGroup(jiraKey, groupId);
	const synced = await syncGroup(services, jiraKey);
	return { ...synced, warnings: [...moved.warnings, ...synced.warnings] };
}

/** Exchanges decisions with the group and reports every member repository's state. */
export async function syncGroup(services: WorkflowServices, jiraKey: string): Promise<GroupResult> {
	const progress = await requireProgress(services, jiraKey);
	if (!progress.group) {
		throw new AppError(
			'GROUP_CONFLICT',
			`Task ${jiraKey} is not in a group. Join one with \`vibe group ${jiraKey} --join <id>\`.`
		);
	}
	if (progress.portable) await services.portable.ensureIdle(jiraKey);
	const plan = await services.deps.taskStore.loadPlan(jiraKey);
	let pushed = 0;
	let pulled = 0;
	let conflicts: string[] = [];
	let group = await services.groups.require(progress.group);
	if (plan) {
		const shared = await exchangeDecisions(services, jiraKey, progress.group, plan);
		({ group, pushed, pulled, conflicts } = shared);
		if (pulled > 0) {
			await services.deps.taskStore.savePlan(jiraKey, plan);
			await archivePlanVersion(services, jiraKey, progress, plan);
		}
	}
	const members = await Promise.all(
		group.members.map(async (member) => {
			const file = path.join(member.stateDir, 'tasks', group.jiraKey, 'progress.json');
			const state = (await fs.pathExists(file)) ? ((await fs.readJson(file)) as ProgressState) : null;
			const status: TaskStatus | 'missing' = state?.status ?? 'missing';
			return {
				repository: member.repository,
				root: member.root,
				branch: member.branch,
				...(member.baseRef && { baseRef: member.baseRef }),
				status,
				commits: state?.commits.length ?? 0,
			};
		})
	);
	return {
		jiraKey,
		group: group.id,
		members,
		decisions: group.decisions.length,
		pushed,
		pulled,
		estimates: group.estimates.length,
		warnings: conflicts.map((conflict) => `Group decision conflict, kept this repository's answer: ${conflict}`),
		nextAction:
			pulled > 0 && plan && !plan.steps.some((step) => step.status === 'committed')
				? `vibe review ${jiraKey}`
				: (await resumeTask(services, jiraKey)).nextAction,
	};
}
