import { eventSchema, type LearningEvent } from '../../contracts/learning.js';
import type { LessonRecord } from '../shared/types.js';
import { digest } from './identity.js';
import type { LessonCandidate } from './lessons.js';
import { normalized, unsafeInput } from './policy.js';
import { indexEntity } from './search-index.js';
import type { Db } from './sqlite.js';
import { audit } from './store.js';

type Action = LearningEvent['action'];
export function events(db: Db, ids?: string[]) {
	if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='learning_event'").get()) return [];
	if (ids?.length === 0) return [];
	const rows = ids
		? db
				.prepare('SELECT * FROM learning_event WHERE id IN (SELECT value FROM json_each(?)) ORDER BY rowid')
				.all(JSON.stringify(ids))
		: db.prepare('SELECT * FROM learning_event ORDER BY rowid').all();
	return eventSchema.array().parse(rows);
}
// The caller holds the project write transaction. A failed learn rolls back both evidence and suggestions.
export function appendEvent(
	db: Db,
	actor: string,
	log: LearningEvent[],
	id: string,
	action: Action,
	source: string,
	task = '',
	detail = ''
) {
	db.exec(`CREATE TABLE IF NOT EXISTS learning_event(
 id TEXT NOT NULL REFERENCES memory(id), version INTEGER NOT NULL, action TEXT NOT NULL,
 source TEXT NOT NULL, task TEXT NOT NULL, detail TEXT NOT NULL, time TEXT NOT NULL,
 PRIMARY KEY(id,version))`);
	const version = (log.filter((e) => e.id === id).at(-1)?.version ?? 0) + 1;
	const event = { id, version, action, source, task, detail, time: new Date().toISOString() };
	db.prepare('INSERT INTO learning_event VALUES(?,?,?,?,?,?,?)').run(
		id,
		version,
		action,
		source,
		task,
		detail,
		event.time
	);
	if (action === 'track-file' || action === 'track-dependency') indexEntity(db, id, action.slice(6), source);
	audit(db, actor, 'learning:' + action, id, null, digest(JSON.stringify(event)));
	log.push(event);
}
export function collect(db: Db, actor: string, lessons: LessonRecord[], key: string, candidates: LessonCandidate[]) {
	const log = events(db);
	const created: string[] = [];
	for (const lesson of lessons) {
		if (lesson.kind !== 'finding' || lesson.status === 'rejected') continue;
		const observations = candidates.filter(
			(c) =>
				c.kind === 'finding' &&
				c.scope === lesson.scope &&
				normalized(c.text) === normalized(lesson.text) &&
				lesson.evidence.some((e) => e.jiraKey === key && e.source === c.source) &&
				!unsafeInput(c.text, c.source, c.suggestion ?? '')
		);
		if (!observations.length) continue;
		const has = (action: Action, task?: string) =>
			log.some((e) => e.id === lesson.id && e.action === action && (!task || e.task === task));
		for (const candidate of observations) {
			if (!has('finding', key)) appendEvent(db, actor, log, lesson.id, 'finding', candidate.source, key);
			const file = candidate.file;
			if (
				file &&
				!unsafeInput(file) &&
				!file.startsWith('/') &&
				!file.includes('\\') &&
				!file.split('/').some((part) => ['', '..', '.', '.git'].includes(part)) &&
				!log.some((e) => e.id === lesson.id && e.action === 'track-file' && e.source === file)
			)
				appendEvent(db, actor, log, lesson.id, 'track-file', file, key);
			if (candidate.verifiedBy && !unsafeInput(candidate.verifiedBy) && !has('verified', key))
				appendEvent(db, actor, log, lesson.id, 'verified', candidate.verifiedBy, key);
		}
		const tasks = new Set(lesson.evidence.map((e) => e.jiraKey).filter((k) => /^[A-Z][A-Z0-9]+-\d+$/.test(k)));
		if (tasks.size >= 2 && !has('correction')) {
			appendEvent(db, actor, log, lesson.id, 'correction', 'independent-tasks', key);
			created.push(lesson.id);
		}
		if (
			has('correction') &&
			!has('distill') &&
			log.filter((e) => e.id === lesson.id && e.action === 'verified').length >= 2
		)
			appendEvent(db, actor, log, lesson.id, 'distill', 'verified-fixes', key);
	}
	return created;
}
