import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { definitionsRoot } from '../core/definitions/resolver.js';
export async function loadSkillText(stage?: string) {
	if (stage !== undefined && !['planning', 'development', 'review', 'decisions', 'recovery', 'usage'].includes(stage))
		throw Error('Unknown stage. See vibe skill for available topics.');
	return readFile(
		path.join(await definitionsRoot(), 'skills/vibe', stage ? 'references/' + stage + '.md' : 'SKILL.md'),
		'utf8'
	);
}
