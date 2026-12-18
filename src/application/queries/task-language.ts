import { z } from 'zod';
import type { Task } from '../../contracts/dashboard.js';
import { hash } from '../../core/portable/artifacts.js';
import { issueImportSchema } from '../../core/portable/issue-import.js';
import { readSnapshotFile } from './files.js';

const overlay = z.strictObject({
	runId: z.string().min(1),
	translations: z.record(z.string().regex(/^[a-f0-9]{64}$/), z.string().trim().min(1)),
});

// Only change the parsed display copy. Never rewrite the source, approval input or evidence references.
export async function localizeTask(task: Task, dir: string, files: ReadonlyMap<string, string>) {
	let translations: Record<string, string> = {};
	let imported: z.infer<typeof issueImportSchema> | undefined;
	const read = async (name: string) => JSON.parse((await readSnapshotFile(dir, name, files.get(name)!)).toString());
	if (files.has('issue-import.json')) {
		try {
			imported = issueImportSchema.parse(await read('issue-import.json'));
		} catch {
			task.warnings.push('无法读取需求译文，已保留原始记录。');
		}
	}
	if (files.has('zh-CN.json')) {
		try {
			const data = overlay.parse(await read('zh-CN.json'));
			if (data.runId === task.runId) translations = data.translations;
		} catch {
			task.warnings.push('本地中文译文不可用，已忽略该文件。');
		}
	}
	const source = imported?.issue;
	const copy = source?.key === task.jiraKey ? imported?.zhCN : undefined;
	const zh = (text: string) => translations[hash(text)] ?? text;
	const title = copy && source?.summary === task.title ? copy.summary : zh(task.title);
	const description =
		copy?.description && source?.description === task.description ? copy.description : zh(task.description);
	const criteria = task.criteria.map((text, i) =>
		copy && source?.acceptanceCriteria[i] === text ? copy.acceptanceCriteria[i]! : zh(text)
	);
	const byText = new Map(task.criteria.map((text, i) => [text, criteria[i]!]));
	if (title !== task.title || description !== task.description || task.criteria.some((c, i) => criteria[i] !== c)) {
		task.originalTitle = task.title;
		task.original = { description: task.description, criteria: task.criteria };
		task.title = title;
		task.description = description;
		task.criteria = criteria;
		for (const item of task.matrix) item.text = byText.get(item.text) ?? item.text;
	}
	if (!Object.keys(translations).length) return;
	if (task.plan) {
		const plan = task.plan;
		plan.summary = zh(plan.summary);
		plan.spec = zh(plan.spec);
		plan.risks = plan.risks.map(zh);
		plan.choices = plan.choices.map(zh);
		for (const step of plan.steps) {
			step.title = zh(step.title);
			step.description = zh(step.description);
		}
	}
	for (const item of task.matrix) {
		for (const result of [item.review, item.verification]) {
			if (result?.reason) result.reason = zh(result.reason);
			for (const e of result?.evidence ?? []) e.observation = zh(e.observation);
		}
	}
	for (const attempt of [...task.attempts, ...task.reviews]) attempt.notes = attempt.notes.map(zh);
	if (task.pendingDecision) task.pendingDecision.reasons = task.pendingDecision.reasons.map(zh);
	if (task.blocker) task.blocker = zh(task.blocker);
}
