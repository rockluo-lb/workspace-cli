import { detailSchema, overviewSchema, type Summary, type Task } from '../../../contracts/dashboard.js';
import type { Todo } from '../../../contracts/todos.js';
import type { readUsage } from '../../../core/state/host-usage.js';
import { humanReviewItems } from '../../../core/templates/human-review.js';
import type { acceptanceDetails } from '../../queries/acceptance.js';
import type { Activity } from '../../queries/activity.js';
import { redact } from '../../queries/files.js';
import { decisionContext } from './decision-context.js';
import { decisionDetails, latestDecision, planDetails, taskScores, taskTimeline } from './presentation.js';
import { reviewStages } from './reviews.js';
type SummaryView = Pick<ReturnType<typeof acceptanceDetails>, 'acceptance'> & {
	approvalsEnabled: boolean;
	displayStatus: Summary['displayStatus'];
	blocker?: string;
	nextAction: string;
	actionKind?: string;
	todos: Todo[];
};
export function toDashboardSummary(taskData: Activity, view: SummaryView, latest = taskTimeline(taskData)[0]) {
	const { key, p, issue, runId, role, committed, dispatched } = taskData;
	const { acceptance, displayStatus, blocker, nextAction, todos } = view;
	return {
		pendingTodos: todos.filter((item) => !item.completion).length,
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
		latest,
		...decisionDetails(taskData, view.approvalsEnabled),
	};
}
export function toDashboardTask(
	taskData: Activity,
	view: SummaryView &
		ReturnType<typeof acceptanceDetails> & {
			previous?: Activity['plan'];
			artifacts: Task['artifacts'];
			usage?: Awaited<ReturnType<typeof readUsage>>;
		}
) {
	const { p, plan, issue, attempts } = taskData;
	const { matrix, displayStatus, actionKind, artifacts, usage, todos } = view;
	const timeline = taskTimeline(taskData);
	const parsed = detailSchema.parse({
		...toDashboardSummary(taskData, view, timeline[0]),
		decisionContext: decisionContext(taskData, view.previous),
		fixes: p.fixes,
		actionKind,
		todos,
		hosts: usage?.hosts,
		hostUsage: usage?.items,
		scores: taskScores(p),
		description: issue.description ?? '',
		criteria: issue.acceptanceCriteria ?? [],
		branch: p.branch,
		currentStep: p.currentStep,
		plan: plan && planDetails(plan, p.commits),
		reviews: reviewStages(taskData),
		timeline,
		latestDecision: latestDecision(p),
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

export function redactTask<T extends Task | Summary>(task: T): T {
	return JSON.parse(JSON.stringify(task, (_key, value) => (typeof value === 'string' ? redact(value) : value)));
}
