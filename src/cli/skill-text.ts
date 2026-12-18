import { resolveDefinitions } from '../core/definitions/resolver.js';

export async function loadSkillText(stage?: string): Promise<string> {
	const { guide } = await resolveDefinitions();
	if (stage === undefined) return guide.content;
	const detail = guide.optionalReferences?.find((ref) => ref.reference.endsWith('/references/' + stage + '.md'));
	if (!detail) throw Error('Unknown stage. See vibe skill for available topics.');
	return detail.content;
}
