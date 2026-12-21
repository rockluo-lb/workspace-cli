export const base = {
	contractVersion: '1.0.0' as const,
	briefVersion: '1.0.0' as const,
	attemptId: 'first',
	runId: 'current',
	jiraKey: 'PJ-1',
	summary: 'edit',
	acceptanceCriteria: [],
	contextPath: 'context',
	reportPath: 'report',
	repository: { root: 'repo', baseSha: 'base', headSha: 'head' },
	diffRange: 'base..head',
	rules: [],
	lessons: [],
	decisions: [],
	notes: [],
	handoff: [],
	contextSources: [],
	reviewContext: { contextVersion: 'v1', issueVersion: 'v1' },
};
export function coding(dev?: string) {
	return {
		...base,
		role: 'coding' as const,
		step: {
			id: 1,
			dev,
			title: 'Edit',
			description: 'Edit page',
			expectedFiles: ['page.ts'],
			verifyCommands: [],
			commitMessage: 'edit',
		},
	};
}
