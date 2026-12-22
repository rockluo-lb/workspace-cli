import { learning } from '../../core/memory/backend.js';
import type { MemoryTarget } from '../../core/memory/identity.js';
import { palaceStatus } from '../../core/memory/palace.js';
import { preferences } from '../../core/memory/preferences.js';
import { redact } from './files.js';

export async function memoryReview(root: MemoryTarget) {
	const review = await preferences(root);
	const insights = (await learning(root)).map((item) => ({
		...item,
		id: redact(item.id),
		text: redact(item.text),
		suggestion: item.suggestion && redact(item.suggestion),
		tasks: item.tasks.map(redact),
		sources: item.sources.map(redact),
		blocked: item.blocked.map(redact),
		history: item.history.map((e) => ({
			...e,
			id: redact(e.id),
			source: redact(e.source),
			task: redact(e.task),
			detail: redact(e.detail),
		})),
	}));
	for (const row of [...review.pending, ...review.history, ...review.pending.flatMap((item) => item.previous)]) {
		row.value = redact(row.value);
		row.sources = row.sources.map(redact);
	}
	return { review, insights };
}
export async function projectMemory(root: string) {
	const view = await palaceStatus(root);
	const review = view.driver && view.mode === 'active' ? await memoryReview(root) : undefined;
	return {
		...view,

		guidance: view.guidance && {
			...view.guidance,
			sources: view.guidance.sources.map((item) => ({
				...item,
				file: redact(item.file),
				description: item.description && redact(item.description).slice(0, 240),
			})),
		},
		...review,
		sample: view.sample.map((row) => ({
			...row,
			id: redact(row.id),
			text: redact(row.text).slice(0, 320),
		})),
	};
}
