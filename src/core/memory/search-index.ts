import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { knowledgeMeta } from '../../contracts/knowledge.js';
import { digest, privateEntry } from './identity.js';
import { publishedRule } from './knowledge-document.js';
import type { Db } from './sqlite.js';
import { terms } from './terms.js';

export function indexEntity(db: Db, id: string, type: string, value: string) {
	db.prepare('INSERT OR IGNORE INTO entity SELECT id,active_version,?,? FROM memory WHERE id=?').run(type, value, id);
}

export function indexLesson(db: Db, id: string, text: string, root?: string) {
	const raw = db.prepare('SELECT applies_to FROM revision WHERE memory_id=? AND version=1').get(id)?.applies_to;
	if (raw && raw !== '{}') {
		const meta = knowledgeMeta.parse(JSON.parse(String(raw)));
		const rule = meta.published && root ? publishedRule(root, meta) : text;
		text = [meta.module, meta.title, meta.scenario, rule, meta.published ? meta.target : undefined]
			.filter(Boolean)
			.join(' ');
	}
	for (const path of text.match(/(?:[\w.-]+\/)+[\w.-]+\.\w+\b/g) ?? []) indexEntity(db, id, 'file', path);
	const suggestions = db
		.prepare('SELECT suggestion FROM evidence WHERE memory_id=? AND suggestion IS NOT NULL')
		.all(id)
		.map((row) => row.suggestion);
	db.prepare('DELETE FROM memory_fts WHERE title=?').run(id);
	db.prepare('INSERT INTO memory_fts(title,text,symbols,terms) VALUES(?,?,?,?)').run(
		id,
		text,
		'',
		terms([text, ...suggestions].join(' '), 256).join(' ')
	);
}

export function upgradeSearch(db: Db, fts: boolean, project: boolean, root: string) {
	db.exec(`CREATE INDEX IF NOT EXISTS memory_status ON memory(status,kind);
 INSERT OR IGNORE INTO entity SELECT memory_id,version,'task',jira_key FROM evidence WHERE jira_key GLOB '[A-Z]*-[0-9]*';`);
	if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='learning_event'").get())
		db.exec(
			`INSERT OR IGNORE INTO entity SELECT l.id,m.active_version,substr(l.action,7),l.source FROM learning_event l JOIN memory m ON m.id=l.id WHERE l.action IN ('track-file','track-dependency')`
		);
	if (project)
		db.exec(
			'CREATE TABLE IF NOT EXISTS guidance(file TEXT PRIMARY KEY,kind TEXT NOT NULL,description TEXT,content TEXT NOT NULL,metadata TEXT NOT NULL,revision TEXT NOT NULL,updated_at TEXT NOT NULL)'
		);
	if (fts) {
		db.exec(
			'CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(title,text,symbols,terms); DELETE FROM memory_fts'
		);
		for (const row of db
			.prepare(
				"SELECT id,text FROM memory JOIN revision ON id=memory_id AND version=active_version WHERE status='approved' AND kind NOT IN ('proposal','preference')"
			)
			.all())
			indexLesson(db, String(row.id), String(row.text), root);
		if (project) {
			db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS guidance_fts USING fts5(file,terms); DELETE FROM guidance_fts');
			for (const row of db.prepare('SELECT file,content FROM guidance').all())
				indexGuidance(db, String(row.file), String(row.content));
		}
	}
	db.exec('PRAGMA user_version=2');
}

export function indexGuidance(db: Db, file: string, content: string) {
	db.prepare('INSERT INTO guidance_fts(file,terms) VALUES(?,?)').run(
		file,
		terms(file + ' ' + content, 2048).join(' ')
	);
}
export function matchQuery(keys: string[]) {
	return keys.map((key) => '"' + key.replaceAll('"', '""') + '"').join(' OR ');
}

const mirror = z.object({
	revision: z.string(),
	updatedAt: z.string(),
	sources: z.array(
		z
			.object({
				file: z.string(),
				kind: z.enum(['rule', 'skill']),
				content: z.string(),
				description: z.string().optional(),
			})
			.passthrough()
	),
});
export async function previousGuidance(file: string) {
	if (!(await privateEntry(file, 'file'))) return;
	const data = JSON.parse(await readFile(file, 'utf8'));
	if (digest(JSON.stringify(data.sources)) !== data.revision) throw Error('Project guidance checksum mismatch');
	return mirror.parse(data);
}
export function replaceGuidance(db: Db, indexed: boolean, data: z.infer<typeof mirror>) {
	db.exec('DELETE FROM guidance');
	if (indexed) db.exec('DELETE FROM guidance_fts');
	const insert = db.prepare('INSERT INTO guidance VALUES(?,?,?,?,?,?,?)');
	for (const { file, kind, content, description, ...meta } of data.sources) {
		insert.run(file, kind, description ?? null, content, JSON.stringify(meta), data.revision, data.updatedAt);
		if (indexed) indexGuidance(db, file, content);
	}
}

export function lessonCandidates(db: Db, indexed: boolean, keys: string[], files: Set<string>, query: string) {
	const fts = new Set<string>(),
		entities = new Set<string>();
	if (indexed && keys.length) {
		for (const row of db
			.prepare('SELECT title FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rank,title LIMIT 128')
			.all(matchQuery(keys)))
			fts.add(String(row.title));
	}
	const paths = JSON.stringify([...files]);
	const refs = JSON.stringify(query.match(/[@\w.-]+(?:\/[\w.-]+)*/g) ?? []);
	for (const row of db
		.prepare(
			`SELECT DISTINCT e.memory_id FROM entity e JOIN memory m ON m.id=e.memory_id AND m.active_version=e.version WHERE m.status='approved' AND
 ((e.type='file' AND e.value IN (SELECT value FROM json_each(?))) OR
 (e.type IN ('dependency','task') AND e.value IN (SELECT value FROM json_each(?))))`
		)
		.all(paths, refs))
		entities.add(String(row.memory_id));
	const selected = new Set([...fts, ...entities]);
	const counts = db
		.prepare(
			"SELECT count(*) total,count(*) FILTER (WHERE status='approved') eligible FROM memory WHERE kind NOT IN ('proposal','preference')"
		)
		.get()!;
	if (!indexed)
		for (const row of db
			.prepare("SELECT id FROM memory WHERE status='approved' AND kind NOT IN ('proposal','preference')")
			.all())
			selected.add(String(row.id));
	return {
		ids: [...selected],
		fts,
		entities,
		ineligible: Number(counts.total) - Number(counts.eligible),
		unrelated: Math.max(0, Number(counts.eligible) - selected.size),
	};
}

export function matchingGuidance(db: Db, indexed: boolean, keys: string[]) {
	if (!keys.length) return [];
	const rows = indexed
		? db
				.prepare('SELECT file FROM guidance_fts WHERE guidance_fts MATCH ? ORDER BY rank,file LIMIT 3')
				.all(matchQuery(keys))
		: db
				.prepare('SELECT file,content FROM guidance ORDER BY file')
				.all()
				.filter((row) =>
					terms(String(row.file) + ' ' + String(row.content), 2048).some((term) => keys.includes(term))
				)
				.slice(0, 3);
	return rows.map((row) => String(row.file));
}
