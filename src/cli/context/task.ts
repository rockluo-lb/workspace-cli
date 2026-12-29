import { acceptanceDetails } from '../../application/queries/acceptance.js';
import { currentActivity, decisionActions } from '../../application/queries/activity.js';
import { taskGuidance } from '../../application/queries/status.js';
import { activityTodos, summaryTodos } from '../../application/queries/todos.js';

import type { QueryContext } from '../runtime.js';
import { requireTaskEntry } from '../task-entry.js';

export const sections = ['summary', 'requirement', 'plan', 'progress', 'acceptance', 'todos', 'full'] as const;
export type TaskSection = (typeof sections)[number];

export async function taskSection(app: QueryContext, key: string, section: TaskSection) {
	const { taskStore, orchestrator } = app;

	const progress = await requireTaskEntry(app, key);
	switch (section) {
		case 'requirement':
			return taskStore.loadRequirement(key);
		case 'plan':
			return taskStore.loadPlan(key);
		case 'progress':
			return progress;
		case 'full':
			return { requirement: await taskStore.loadRequirement(key), plan: await taskStore.loadPlan(key), progress };
	}
	const task = await currentActivity(process.cwd(), app, key, 'read');
	if (section === 'todos') return activityTodos(task);
	const { matrix, acceptance } = acceptanceDetails(task, false);
	if (section === 'acceptance')
		return {
			acceptance,
			matrix: matrix.map(
				({ id, text, stepIds, verificationMethods, review, verification, attemptId, feedback }) => ({
					id,
					text,
					stepIds,
					verificationMethods,
					review,
					verification,
					attemptId,
					feedback: feedback.map(({ canFix: _canFix, ...item }) => item),
				})
			),
			warnings: task.warnings,
		};
	const todos = await summaryTodos(task);
	const next = await taskGuidance(orchestrator, task, acceptance, todos);
	return {
		jiraKey: key,
		runId: task.runId,
		title: task.issue.summary,
		branch: task.p.branch,
		status: task.p.status,
		currentStep: task.p.currentStep,
		phase: next.displayStatus,
		blocker: next.blocker,
		decisionActions: decisionActions(task, true),
		activeRole: task.role,
		steps: task.steps.map(({ id, title, status, dev, acceptanceIds }) => ({
			id,
			title,
			status,
			dev,
			acceptanceIds,
		})),
		openFixes: task.p.fixes
			?.filter((f) => !f.sha)
			.map(({ id, description, acceptanceIds }) => ({ id, description, acceptanceIds })),
		acceptance,
		pendingDecision: task.pending,
		pendingTodos: todos
			?.filter((t) => !t.completion)
			.map(({ id, kind, priority, observed }) => ({ id, kind, priority, observed })),
		actionKind: next.actionKind,
		nextAction: next.nextAction,
		warnings: task.warnings,
	};
}
