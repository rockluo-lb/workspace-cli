import fs from 'fs-extra';
import path from 'node:path';
import { expect, it } from 'vitest';
import { snapshotProjectSkills } from '../../src/core/definitions/project-skills.js';
import { classify } from '../../src/core/routing/profile.js';
import { matchesSkill, skillCondition } from '../../src/core/routing/skill-router.js';
import { createTempDir } from '../helpers/test-env.js';

const task = classify({ key: 'PJ-2', summary: 'Button typo', labels: [], links: [], acceptanceCriteria: [] });
it('matches profiles and signals together, rejecting unknown conditions', () => {
	expect(matchesSkill({ profile: 'quick', uiChange: true, permissionChange: false }, task)).toBe(true);
	expect(matchesSkill({ profile: 'complex', uiChange: true }, task)).toBe(false);
	expect(matchesSkill({ uiChange: false }, task)).toBe(false);
	expect(() => skillCondition.parse({ ui: true })).toThrow();
});
it('pins only matching bundles and keeps their role limits', async () => {
	const root = await createTempDir('router-');
	for (const name of ['always', 'browser', 'shared', 'guide']) await fs.writeFile(path.join(root, name), name);
	const entries = [
		{ path: 'always', roles: ['coding'] },
		{ path: 'browser', roles: ['verify'], when: { uiChange: true }, references: ['guide'] },
		{ path: 'shared', roles: ['lead'], when: { sharedComponent: true } },
	];
	await fs.writeJson(path.join(root, 'vibe.skills.json'), { skills: entries });
	const history = path.join(root, 'history');
	const { skills } = await snapshotProjectSkills(root, history, undefined, task);
	expect(skills.map((s) => s.reference)).toEqual(['always', 'browser']);
	expect(skills[1]).toMatchObject({ roles: ['verify'], attachments: [{ reference: 'guide' }] });
	await fs.writeFile(path.join(root, 'guide'), 'new');
	expect(await fs.readFile(skills[1]!.attachments![0]!.snapshotPath, 'utf8')).toBe('guide');
	entries[1]!.references = ['shared'];
	await fs.writeJson(path.join(root, 'vibe.skills.json'), { skills: entries });
	await expect(snapshotProjectSkills(root, history, undefined, task)).rejects.toThrow('exceeds');
});
