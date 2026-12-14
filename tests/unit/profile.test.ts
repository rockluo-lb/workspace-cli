import { expect, it } from 'vitest';
import { classify } from '../../src/core/routing/profile.js';

const issue = { key: 'PJ-1', summary: '调整按钮文案', labels: [], links: [], acceptanceCriteria: ['Update label'] };
it('routes narrow copy changes conservatively', () => {
	expect(classify(issue)).toMatchObject({ profile: 'quick', signals: ['uiChange'] });
	expect(classify({ ...issue, description: '保存数据' }).profile).toBe('standard');
	expect(classify({ ...issue, summary: 'Fix bug' }).profile).toBe('standard');
});
it('retains risk signals even with an explicit profile', () => {
	const shared = { ...issue, description: '共享组件' };
	expect(classify(shared).profile).toBe('complex');
	expect(classify(shared, 'quick', ['dataMutation']).signals).toContain('sharedComponent');
	expect(classify(shared, 'quick').profile).toBe('quick');
	expect(classify(issue, undefined, ['crossRepository']).profile).toBe('complex');
});

it('does not pad quick generated plans with placeholder steps', async () => {
	const { DefaultPlanner } = await import('../../src/core/planning/planner.js');
	const { MockAIProvider } = await import('../../src/core/planning/mock-ai-provider.js');
	const { defaultConfig } = await import('../../src/core/shared/config.js');
	const planner = new DefaultPlanner(new MockAIProvider(), defaultConfig);
	const plan = await planner.generate({
		classification: classify(issue),
		issue,
		links: [],
		jiraKey: issue.key,
		config: defaultConfig,
		repoContext: {
			repoName: 'test',
			packageManager: 'pnpm',
			workspaceType: 'single',
			apps: [],
			packages: [],
			routes: [],
			testTools: [],
			partial: false,
		},
	});
	expect(plan.steps).toHaveLength(1);
});
