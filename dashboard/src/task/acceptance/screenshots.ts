import type { Task } from '../../../../src/contracts/dashboard';

export function screenshotInfo(name: string, key: string) {
	const filename = name.split('/').at(-1) ?? '';
	const match = /^(.+)-(mock|live)-[a-f0-9]{64}\.(png|jpg|webp)$/.exec(filename);
	if (!match || !filename.startsWith(key + '-')) return;
	return { title: match[1]!.slice(key.length + 1), mock: match[2] === 'mock' };
}

export function screenshotName(attempt: string | undefined, reference: string) {
	return 'attempts/' + attempt + '/' + reference;
}
export function currentScreenshots(task: Task) {
	const images = new Map<
		string,
		{ id: string; title: string; mock: boolean; criteria: Set<string>; observations: Set<string> }
	>();
	const artifacts = new Map(task.artifacts.map((file) => [file.name, file]));
	for (const item of task.matrix) {
		for (const evidence of item.verification?.evidence ?? []) {
			if (!item.attemptId || !evidence.reference.startsWith('screenshots/')) continue;
			const file = artifacts.get(screenshotName(item.attemptId, evidence.reference));
			if (!file?.type.startsWith('image/')) continue;
			const info = screenshotInfo(file.name, task.jiraKey);
			if (!info) continue;
			const image = images.get(file.id) ?? {
				id: file.id,
				...info,
				criteria: new Set<string>(),
				observations: new Set<string>(),
			};
			image.criteria.add(item.id);
			image.observations.add(evidence.observation);
			images.set(file.id, image);
		}
	}
	return images;
}

export type Shot = {
	id: string;
	title: string;
	mock?: boolean;
	criteria?: Set<string>;
	observations?: Set<string>;
};
