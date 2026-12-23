import { writeFile } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { privateEntry, type Identity } from './identity.js';
import { previousGuidance, replaceGuidance, upgradeSearch } from './search-index.js';

export type Db = DatabaseSync;
const fts = 'CREATE VIRTUAL TABLE memory_fts USING fts5(title,text,symbols,terms)';
let probe: ReturnType<typeof detect> | undefined;
async function detect() {
	try {
		const { DatabaseSync } = await import('node:sqlite');
		const db = new DatabaseSync(':memory:');
		try {
			db.exec(fts);
			return { DatabaseSync, fts: true };
		} catch {
			return { DatabaseSync, fts: false };
		} finally {
			db.close();
		}
	} catch {
		return null;
	}
}
export function capabilities() {
	return (probe ??= detect());
}

const schema = `
CREATE TABLE identity (scope TEXT NOT NULL,owner TEXT NOT NULL,library TEXT NOT NULL);
CREATE TABLE memory (id TEXT PRIMARY KEY,kind TEXT NOT NULL,topic_key TEXT NOT NULL,active_version INTEGER NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE revision (memory_id TEXT REFERENCES memory(id),version INTEGER NOT NULL,text TEXT NOT NULL,value_json TEXT,applies_to TEXT NOT NULL,content_hash TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(memory_id,version));
CREATE TABLE entity (memory_id TEXT,version INTEGER,type TEXT,value TEXT,PRIMARY KEY(memory_id,version,type,value),FOREIGN KEY(memory_id,version) REFERENCES revision(memory_id,version));
CREATE INDEX entity_lookup ON entity(type,value);
CREATE TABLE evidence (memory_id TEXT,version INTEGER,source_type TEXT,source_ref TEXT,jira_key TEXT,run_id TEXT,digest TEXT,outcome TEXT,suggestion TEXT,PRIMARY KEY(memory_id,version,source_type,source_ref,digest),FOREIGN KEY(memory_id,version) REFERENCES revision(memory_id,version));
CREATE TABLE conflict (id TEXT PRIMARY KEY,left_ref TEXT,right_ref TEXT,input_digest TEXT,status TEXT,resolution TEXT,actor TEXT,reason TEXT);
CREATE TABLE audit (event_id INTEGER PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,record_ref TEXT NOT NULL,before_hash TEXT,after_hash TEXT,timestamp TEXT NOT NULL);
CREATE TABLE imports(source TEXT,legacy_id TEXT,digest TEXT,memory_id TEXT REFERENCES memory(id),PRIMARY KEY(source,legacy_id,digest));
PRAGMA user_version=1;`;

export function transaction<T>(db: Db, operation: () => T) {
	db.exec('BEGIN IMMEDIATE');
	try {
		const value = operation();
		db.exec('COMMIT');
		return value;
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
}
export async function openLibrary(identity: Identity, scope: 'user' | 'project', create = false) {
	const runtime = await capabilities();
	if (!runtime) throw Error('SQLite unavailable. Use a Node build with node:sqlite or stay in legacy mode.');
	const store = identity.store;
	if (!store) throw Error('Memory identity unavailable.');
	const file = scope === 'user' ? store.userDb : store.projectDb;
	const id = scope === 'user' ? store.userId : identity.projectId;
	const exists = await privateEntry(file, 'file');
	if (!exists && !create) throw Error('Memory database missing. Restore it before continuing.');
	if (!exists) await writeFile(file, '', { flag: 'wx', mode: 0o600 });
	for (const suffix of ['-journal', '-wal', '-shm']) await privateEntry(file + suffix, 'file');
	const db = new runtime.DatabaseSync(file);
	try {
		db.exec('PRAGMA busy_timeout=250; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
		if (!exists)
			transaction(db, () => {
				db.exec(schema);
				db.prepare('INSERT INTO identity VALUES(?,?,?)').run(scope, store.userId, id);
			});
		const meta = db.prepare('SELECT * FROM identity').get();
		if (
			![1, 2].includes(Number(db.prepare('PRAGMA user_version').get()?.user_version)) ||
			meta?.owner !== store.userId ||
			meta?.scope !== scope ||
			meta?.library !== id
		)
			throw Error('Unexpected memory schema or owner.');
		const hasIndex = () =>
			Number(
				db
					.prepare(
						"SELECT count(*) n FROM sqlite_master WHERE name='memory_fts' OR (name='guidance_fts' AND ?='project')"
					)
					.get(scope)?.n
			) === (scope === 'project' ? 2 : 1);
		const v1 = db.prepare('PRAGMA user_version').get()?.user_version === 1;
		if (v1 || (runtime.fts && !hasIndex())) {
			const previous = v1 && scope === 'project' ? await previousGuidance(file + '.guidance.json') : undefined;
			transaction(db, () => {
				if (db.prepare('PRAGMA user_version').get()?.user_version === 2 && (!runtime.fts || hasIndex())) return;
				upgradeSearch(db, runtime.fts, scope === 'project', store.root);
				if (previous) replaceGuidance(db, runtime.fts, previous);
			});
		}
		const indexed = runtime.fts && hasIndex();
		return { db, indexed };
	} catch (error) {
		db.close();
		throw error;
	}
}
