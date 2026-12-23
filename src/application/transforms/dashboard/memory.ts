import type { LearningItem } from '../../../contracts/learning.js';
import type { PalaceView } from '../../../contracts/palace.js';
import type { Preferences } from '../../../contracts/preferences.js';
import { redact } from '../../queries/files.js';
export function toMemoryReview(input: Preferences, items: LearningItem[]) {
	const review = structuredClone(input);
	const insights = items.map((item) => ({
		...item,
		...(item.knowledge?.anchor && { knowledge: { ...item.knowledge, anchor: redact(item.knowledge.anchor) } }),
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
export function toProjectMemory(view: PalaceView, review?: ReturnType<typeof toMemoryReview>) {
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
