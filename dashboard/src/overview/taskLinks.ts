import { type Summary } from '../../../src/contracts/dashboard';

export function taskId(t: Summary) {
	return t.workspace + '/' + t.jiraKey;
}
export function destination(t: Summary, area: string, current: string) {
	const view =
		area === 'activity'
			? 'activity'
			: area === '/acceptance'
				? 'acceptance'
				: t.pendingDecision
					? 'decision'
					: t.acceptance || t.displayStatus === 'Ready'
						? 'acceptance'
						: 'plan';
	return '/tasks/' + t.jiraKey + '?view=' + view + (current === t.workspace ? '' : '&workspace=' + t.workspace);
}
