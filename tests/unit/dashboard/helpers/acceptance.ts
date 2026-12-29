import { activityReader } from '../../../../src/application/queries/activity.js';
import { createQueryApp } from '../../../../src/core/create-app.js';
import { coding } from '../../../helpers/role-brief.js';
import { dashboardFixture, key } from './fixture.js';

export async function acceptedTask() {
	const { project } = await dashboardFixture();
	const { step } = coding();
	const { root, taskStore } = await project('checkout', {
		status: 'verifying',
		commits: [{ step: step.id, sha: 'head', message: step.commitMessage }],
		portable: { runId: 'run1', leadSessionId: 'lead', baseSha: 'base' },
	});
	const plan = await taskStore.loadPlan(key);
	if (!plan) throw Error('Missing fixture plan');
	plan.acceptanceCriteria = [
		{ id: 'save', text: '保存' },
		{ id: 'cancel', text: '取消' },
	];
	plan.steps = [{ ...step, status: 'pending', acceptanceIds: ['save', 'cancel'] }];
	await taskStore.savePlan(key, plan);
	const app = await createQueryApp(root);
	const task = await activityReader(root, app).readActivity(key);
	const receipt = {
		contractVersion: '1.0.0' as const,
		jiraKey: key,
		runId: 'run1',
		sessionId: 'worker',
		reportPath: 'report.md',
		briefHash: 'brief',
		headSha: 'head',
		openQuestions: [],
		verdict: 'pass' as const,
	};
	task.receipts.review = {
		...receipt,
		role: 'branch-review',
		baseSha: 'base',
		attemptId: 'review',
		findings: [],
		acceptance: [
			{ id: 'save', status: 'covered' },
			{ id: 'cancel', status: 'covered' },
		],
	};
	task.receipts.verification = {
		...receipt,
		role: 'verify',
		attemptId: 'verify',
		commands: [],
		missingCommands: [],
		acceptance: [
			{ id: 'save', status: 'passed' },
			{ id: 'cancel', status: 'passed' },
		],
	};
	return { task, orchestrator: app.orchestrator, portable: app.orchestrator.portable };
}
