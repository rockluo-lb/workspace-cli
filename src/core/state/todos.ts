import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { todoSchema, type Todo } from '../../contracts/todos.js';
import type { Deviation, TaskSpec } from '../contracts/task-spec.js';
import { hash } from '../portable/artifacts.js';

export const todoFile = 'todo-archive.json';
export type ReportedDeviation = { at: string; stage: string; item: Deviation };
const archive = z.strictObject({ runId: z.string(), items: z.array(todoSchema.required({ completion: true })) });
const missing =
	/TODO\(design\)|(?:缺少|缺失|暂无|没有|未提供|无)(?:对应)?(?:设计稿|交互稿|Figma)|(?:设计稿|Figma)(?:缺失|未提供)|\b(?:no|missing) (?:figma|design)\b/i;
export async function taskTodos(
	dir: string,
	runId: string | null,
	spec: TaskSpec | undefined,
	reports: ReportedDeviation[]
) {
	if (!runId) return [];
	const current = new Map<string, Todo>();
	function add(item: Deviation, stage: string) {
		const kind = item.kind ?? (missing.test(item.observed) ? 'design-gap' : 'implementation');
		const priority = item.priority ?? current.get(item.id)?.priority ?? 'important';
		const token = hash(
			JSON.stringify([
				runId,
				kind,
				item.id,
				item.expected,
				item.observed,
				item.disposition,
				...(priority === 'important' ? [] : [priority]),
			])
		);
		current.set(item.id, { ...item, priority, dev: item.dev ?? current.get(item.id)?.dev, kind, stage, token });
	}
	for (const item of spec?.deviations ?? []) add(item, 'requirement');
	for (const { item, stage } of reports.sort((a, b) => a.at.localeCompare(b.at))) add(item, stage);
	// Older specifications sometimes explicitly flagged gaps in advisory questions or scope notes.
	if (spec && !spec.deviations?.length) {
		const notes = [...spec.expectedBehavior, ...spec.constraints];
		const gaps = spec.openQuestions.filter((q) => missing.test(q.question));
		for (const q of gaps)
			add(
				{
					id: 'gap-' + hash(q.question).slice(0, 10),
					kind: 'design-gap',
					expected: '补充或确认缺失的设计',
					observed: q.question,
					disposition: q.recommendation ?? '待确认',
				},
				'requirement'
			);
		for (const text of notes) {
			const gap = missing.test(text);
			if (
				gap
					? gaps.length
					: !/(?:intentional|registered) deviation\b|明确偏差|实现偏差|TODO\(deviation\)/i.test(text)
			)
				continue;
			add(
				{
					id: 'spec-' + hash(text).slice(0, 10),
					kind: gap ? 'design-gap' : 'implementation',
					expected: gap ? '确认缺失的设计' : '核对原始需求与参考实现',
					observed: text,
					disposition: '待确认',
				},
				'requirement'
			);
		}
	}
	const items = [...current.values()];
	const file = path.join(dir, todoFile);
	const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (stat) {
		if (!stat.isFile() || stat.nlink !== 1) throw Error('Invalid TODO archive');
		const saved = archive.parse(JSON.parse(await readFile(file, 'utf8')));
		if (saved.runId === runId)
			for (const done of saved.items) {
				const live = items.find((i) => i.token === done.token);
				if (live) live.completion = done.completion;
				else items.push({ ...done, historical: true });
			}
	}
	return items;
}

export function todoBlocker(items: Todo[] | undefined) {
	if (!items) return '待办记录暂不可读，请检查本地归档后再交付。';
	const ids = items.filter((t) => !t.completion && t.priority === 'blocking').map((t) => t.id);
	if (ids.length) return '请先解决阻塞交付的 TODO 并记录证据：' + ids.join('、');
}
