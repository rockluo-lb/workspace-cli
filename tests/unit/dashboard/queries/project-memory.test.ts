import { expect, it } from 'vitest';
import { projectMemory } from '../../../../src/application/queries/project-memory.js';
import { syncProjectGuidance } from '../../../../src/core/memory/project-guidance.js';
import { dashboardFixture } from '../helpers/fixture.js';

it('exposes only redacted guidance metadata for the selected project before binding', async () => {
	const { project } = await dashboardFixture();
	const local = await project('local');
	const other = await project('other');
	await syncProjectGuidance(local.root, {
		applied: [],
		onDemand: [],
		agentsMd: 'private rule body',
		skills: [{ file: 'checkout/SKILL.md', content: 'private skill body', description: 'token=example' }],
	});
	const view = await projectMemory(local.root);
	expect(view.mode).toBe('unbound');
	expect(view.review).toBeUndefined();
	expect(view.guidance?.sources).toEqual([
		{ file: 'AGENTS.md', kind: 'rule' },
		{ file: 'checkout/SKILL.md', kind: 'skill', description: 'token=[redacted]' },
	]);
	expect((await projectMemory(other.root)).guidance).toBeUndefined();
});
