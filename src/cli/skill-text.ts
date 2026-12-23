import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { definitionsRoot } from '../core/definitions/resolver.js';
import { hash } from '../core/portable/artifacts.js';
import type { PortableDefinitions } from '../core/shared/types.js';
const sections = ['planning', 'development', 'review', 'decisions', 'recovery', 'usage'];
export async function loadSkillText(stage?: string) {
	if (stage !== undefined && !sections.includes(stage))
		throw Error('Unknown stage. See vibe skill for available topics.');
	return readFile(
		path.join(await definitionsRoot(), 'skills/vibe', stage ? 'references/' + stage + '.md' : 'SKILL.md'),
		'utf8'
	);
}

export async function guideRevision(pinned?: PortableDefinitions) {
	const guide = pinned?.skills.find((s) => s.reference.endsWith('/vibe/SKILL.md'));
	const root = path.join(await definitionsRoot(), 'skills/vibe');
	const names = ['guide', ...sections];
	const entries = await Promise.all(
		names.map(async (name) => {
			const relative = name === 'guide' ? 'SKILL.md' : 'references/' + name + '.md';
			const prior =
				name === 'guide' ? guide : guide?.attachments?.find((a) => a.reference.endsWith('/' + relative));
			const digest = hash(await readFile(path.join(root, relative)));
			return { name, digest, changed: prior && prior.contentHash !== digest };
		})
	);
	const changed = entries.filter((e) => e.changed).map((e) => e.name);
	return {
		revision: hash(entries.map((e) => e.digest).join('')).slice(0, 12),
		changedSinceStart: changed,
		...(changed.length && {
			instruction:
				'Refresh changed guidance once per revision before dispatch. Use vibe skill for guide or vibe skill --stage NAME for changed stages.',
		}),
	};
}
