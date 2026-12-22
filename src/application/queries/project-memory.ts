import { learning } from '../../core/memory/backend.js';
import type { MemoryTarget } from '../../core/memory/identity.js';
import { palaceStatus } from '../../core/memory/palace.js';
import { preferences } from '../../core/memory/preferences.js';
import { toMemoryReview, toProjectMemory } from '../transforms/dashboard/memory.js';

export async function memoryReview(root: MemoryTarget) {
	const review = await preferences(root);
	return toMemoryReview(review, await learning(root));
}
export async function projectMemory(root: string) {
	const view = await palaceStatus(root);
	const review = view.driver && view.mode === 'active' ? await memoryReview(root) : undefined;
	return toProjectMemory(view, review);
}
