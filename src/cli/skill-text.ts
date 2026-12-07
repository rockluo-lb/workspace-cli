import { resolveDefinitions } from '../core/definitions/resolver.js';

export async function loadSkillText(): Promise<string> {
	return (await resolveDefinitions()).guide.content;
}
