import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { type Summary, type Task } from '../../../contracts/dashboard.js';
import { hash } from '../../../core/portable/artifacts.js';
import { checkScreenshotFiles } from '../../../core/portable/screenshots.js';
import type { Activity } from '../activity.js';
import { types } from '../files.js';
export function taskArtifacts(
	key: string,
	runId: string | null,
	files: ReadonlyMap<string, string>,
	attempts: Task['attempts'],
	displayStatus: Summary['displayStatus']
) {
	const artifacts: Task['artifacts'] = [];
	const available = new Map<string, string>();
	for (const [name, identity] of files) {
		const type = types[path.extname(name).toLowerCase()];
		if (!type) continue;
		const attempt = attempts.find((a) => name.startsWith('attempts/' + a.id + '/') && a.acceptedAt);
		if (!(
			name.startsWith('reports/') ||
			name.startsWith('screenshots/') ||
			name.startsWith('evidence/') ||
			(attempt &&
				(/\/(accepted-report|acceptance|branch-review-evidence)\.md$/.test(name) || type.startsWith('image/')))
		))
			continue;
		if (name === 'reports/pr.md' && displayStatus !== 'Ready') continue;
		const id = hash(JSON.stringify([key, runId, name, identity]));
		available.set(id, name);
		artifacts.push({ id, name, type });
	}
	return { artifacts, available };
}

const screenshotLinks = z.array(
	z.object({
		criteria: z.array(z.string()).min(1),
		reference: z.string().startsWith('screenshots/'),
		observation: z.string().trim().min(1),
	})
);

export async function addScreenshotLinks({ dir, files, receipts }: Activity, matrix: Task['matrix']) {
	const result = receipts.verification;
	if (result?.role !== 'verify' || !matrix.length) return;
	const name = 'attempts/' + result.attemptId + '/screenshot-links.json';
	if (!files.has(name)) return;
	const links = screenshotLinks.parse(JSON.parse(await readFile(path.join(dir, name), 'utf8')));
	await checkScreenshotFiles(
		path.dirname(path.join(dir, name)),
		result.jiraKey,
		new Set(links.map((link) => link.reference))
	);
	for (const item of matrix) {
		if (!item.verification) continue;
		const extra = links
			.filter((link) => link.criteria.includes(item.id))
			.map(({ reference, observation }) => ({
				kind: 'visual',
				reference,
				observation: '补充对照 · ' + observation,
			}));
		if (extra.length)
			item.verification = {
				...item.verification,
				evidence: [...(item.verification.evidence ?? []), ...extra],
			};
	}
}
