import { z } from 'zod';
import { knowledgeMeta } from '../../contracts/knowledge.js';
import type { LessonRecord } from '../shared/types.js';
import { digest } from './identity.js';
import { lessonId } from './lessons.js';
import { indexEntity, indexLesson } from './search-index.js';
import type { Db } from './sqlite.js';

export const lessonSchema = z
	.object({
		knowledge: knowledgeMeta.optional(),
		id: z.string().min(1),
		kind: z.enum(['decision', 'review', 'finding', 'files']),
		text: z
			.string()
			.min(1)
			.refine((value) => !!value.trim()),
		status: z.enum(['pending', 'approved', 'rejected']),
		scope: z.string().default(''),
		evidence: z.array(z.object({ jiraKey: z.string(), source: z.string(), suggestion: z.string().optional() })),
	})
	.transform((row) => (row.knowledge?.anchor ? row : { ...row, text: row.text.trim() }));
export type Library = { db: Db; indexed: boolean };
export function records(db: Db, scope: string, ids?: string[]): LessonRecord[] {
	if (ids?.length === 0) return [];
	const filter = ids ? ' AND m.id IN (SELECT value FROM json_each(?))' : '';
	const params = ids ? [JSON.stringify(ids)] : [];
	const items = db
		.prepare(
			"SELECT m.id,m.kind,r.text,m.status,r.applies_to FROM memory m JOIN revision r ON m.id=r.memory_id AND m.active_version=r.version WHERE m.kind NOT IN ('proposal','preference')" +
				filter +
				' ORDER BY m.rowid'
		)
		.all(...params);
	const evidence = new Map<string, LessonRecord['evidence']>();
	for (const e of db
		.prepare(
			"SELECT e.* FROM evidence e JOIN memory m ON e.memory_id=m.id AND e.version=m.active_version WHERE m.kind NOT IN ('proposal','preference')" +
				filter +
				' ORDER BY e.rowid'
		)
		.all(...params)) {
		const key = String(e.memory_id);
		const list = evidence.get(key) ?? [];
		list.push({
			jiraKey: String(e.jira_key),
			source: String(e.source_ref),
			...(typeof e.suggestion === 'string' && { suggestion: String(e.suggestion) }),
		});
		evidence.set(key, list);
	}
	return items.map((row) =>
		lessonSchema.parse({
			...row,
			knowledge: row.applies_to && row.applies_to !== '{}' ? JSON.parse(String(row.applies_to)) : undefined,
			scope,
			evidence: evidence.get(String(row.id)) ?? [],
		})
	);
}

export function audit(db: Db, actor: string, action: string, id: string, before: string | null, after: string | null) {
	db.prepare('INSERT INTO audit(actor,action,record_ref,before_hash,after_hash,timestamp) VALUES(?,?,?,?,?,?)').run(
		actor,
		action,
		id,
		before,
		after,
		new Date().toISOString()
	);
}
export function persist(lib: Library, actor: string, lesson: LessonRecord, source?: string) {
	const { db, indexed } = lib;
	const { id, kind, text, status } = lesson;
	const content = digest(JSON.stringify([kind, text]));
	const now = new Date().toISOString();
	const found = db
		.prepare(
			'SELECT m.status,m.active_version,r.content_hash FROM memory m JOIN revision r ON r.memory_id=m.id AND r.version=m.active_version WHERE m.id=?'
		)
		.get(id);
	if (found && found.content_hash !== content)
		throw Error('Lesson ID has conflicting content. Resolve the source before importing.');
	const fingerprint = digest(JSON.stringify([content, status, lesson.evidence]));
	if (
		source &&
		db.prepare('SELECT 1 FROM imports WHERE source=? AND legacy_id=? AND digest=?').get(source, id, fingerprint)
	)
		return false;
	if (source && found && found.status !== status)
		throw Error('The source and library reviews conflict. Check both statuses before importing.');
	if (!found) {
		db.prepare('INSERT INTO memory VALUES(?,?,?,1,?,?)').run(id, kind, lessonId(kind, text), status, now);
		db.prepare('INSERT INTO revision VALUES(?,1,?,NULL,?,?,?)').run(
			id,
			text,
			JSON.stringify(lesson.knowledge ?? {}),
			content,
			now
		);
		audit(db, actor, source ? 'import' : 'create', id, null, content);
	}
	if (source) db.prepare('INSERT INTO imports VALUES(?,?,?,?)').run(source, id, fingerprint, id);
	const version = Number(found?.active_version ?? 1);
	for (const evidence of lesson.evidence) {
		const key = digest(JSON.stringify([evidence.jiraKey, evidence.source, evidence.suggestion]));
		if (
			found &&
			db.prepare('SELECT 1 FROM evidence WHERE memory_id=? AND version=? AND digest=?').get(id, version, key)
		)
			continue;
		const saved = db
			.prepare('INSERT OR IGNORE INTO evidence VALUES(?,?,?,?,?,NULL,?,?,?)')
			.run(
				id,
				version,
				source ? 'legacy' : 'task',
				evidence.source,
				evidence.jiraKey,
				key,
				'source',
				evidence.suggestion ?? null
			);
		if (saved.changes && /^[A-Z][A-Z0-9]+-\d+$/.test(evidence.jiraKey))
			indexEntity(db, id, 'task', evidence.jiraKey);
		if (saved.changes) audit(db, actor, 'evidence', id, null, key);
	}
	if (indexed && !lesson.knowledge?.published && (found?.status ?? status) === 'approved') indexLesson(db, id, text);
	return !found;
}

export function review(lib: Library, actor: string, id: string, status: 'approved' | 'rejected', scope: string) {
	const { db, indexed } = lib;
	const lesson = records(db, scope).find((l) => l.id === id);
	if (!lesson) throw Error('Unknown memory in this project.');
	if (lesson.status === status) return lesson;
	const result = db
		.prepare('UPDATE memory SET status=? WHERE id=? AND status=? AND active_version=1')
		.run(status, id, lesson.status);
	if (!result.changes) throw Error('Memory version changed. Reload and try again.');
	if (indexed) {
		if (status === 'approved') indexLesson(db, id, lesson.text);
		else db.prepare('DELETE FROM memory_fts WHERE title=?').run(id);
	}
	audit(db, actor, status, id, digest(lesson.status), digest(status));
	return { ...lesson, status };
}
