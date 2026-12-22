import { detailSchema, overviewSchema, type Summary, type Task } from '../../../contracts/dashboard.js';
import type { Todo } from '../../../contracts/todos.js';
import type { readUsage } from '../../../core/state/host-usage.js';
import { humanReviewItems } from '../../../core/templates/human-review.js';
import type { acceptanceDetails } from '../../queries/acceptance.js';
import type { Activity } from '../../queries/activity.js';
import { redact } from '../../queries/files.js';
import { decisionDetails, planDetails, taskScores, taskTimeline } from './presentation.js';
export function toDashboardTask(
	taskData: Activity,
	view: ReturnType<typeof acceptanceDetails> & {
		approvalsEnabled: boolean;
		displayStatus: Summary['displayStatus'];
		blocker?: string;
		nextAction: string;
		actionKind?: string;
		artifacts: Task['artifacts'];
		usage?: Awaited<ReturnType<typeof readUsage>>;
		todos: Todo[];
	}
) {
	const { key, p, plan, issue, runId, attempts, role, committed, dispatched } = taskData;
	const { matrix, acceptance, displayStatus, blocker, actionKind, nextAction, artifacts, usage, todos } = view;
	const timeline = taskTimeline(taskData);
	const decision = decisionDetails(taskData, view.approvalsEnabled);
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
	return parsed;
}
export function toDashboardOverview(input: {
	tasks: Summary[];
	unreadable: string[];
	workspace: string;
	name: string;
	approvalsEnabled: boolean;
	feedbackEnabled: boolean;
}) {
	const { unreadable, approvalsEnabled, feedbackEnabled } = input;
	const tasks = [...input.tasks].sort((a, b) => (b.latest?.at ?? '').localeCompare(a.latest?.at ?? ''));
	const count = (...states: Summary['displayStatus'][]) =>
		tasks.filter((t) => states.includes(t.displayStatus)).length;
	return overviewSchema.parse({
		workspace: input.workspace,
		approvalsEnabled,
		feedbackEnabled,
		name: input.name,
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

export function redactTask(task: Task): Task {
	return JSON.parse(JSON.stringify(task, (_key, value) => (typeof value === 'string' ? redact(value) : value)));
}
