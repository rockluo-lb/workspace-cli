import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import { z } from 'zod';
import { palaceSchema, type PalaceOperation } from '../../contracts/palace.js';
import { resolveStateBaseDir } from '../shared/state-paths.js';
import type { LessonRecord } from '../shared/types.js';
import { digest, privateEntry, resolveIdentity, statIfPresent, type Identity, type Principal } from './identity.js';
import { events } from './learning-events.js';
import { lessonsPath } from './lessons.js';
import { guidanceSummary } from './project-guidance.js';
import { capabilities, openLibrary, transaction } from './sqlite.js';
import { audit, lessonSchema, persist, records, type Library } from './store.js';

const bindingSchema = z.strictObject({
	projectId: z.string(),
	legacyProject: z.string(),
	mode: z.enum(['bound', 'staged', 'active', 'rollback']),
	snapshot: z.string().optional(),
	baseline: z.number().optional(),
});
type Binding = z.infer<typeof bindingSchema>;
export async function binding(identity: Identity) {
	const file = identity.store?.binding;
	if (!file || !(await privateEntry(file, 'file'))) return;
	return bindingSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}
async function save(file: string, data: Binding) {
	const temp = file + '.' + randomUUID();
	await writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
	await rename(temp, file);
}
export async function withMemoryLock<T>(work: () => Promise<T>) {
	const release = await lockfile.lock(lessonsPath(resolveStateBaseDir()), {
		realpath: false,
		lockfilePath: path.join(resolveStateBaseDir(), '.memory-write.lock'),
		retries: { retries: 4, minTimeout: 60, maxTimeout: 200 },
	});
	try {
		return await work();
	} finally {
		await release();
	}
}
function counts(rows: LessonRecord[]) {
	const result = { approved: 0, rejected: 0, pending: 0 };
	for (const row of rows) result[row.status]++;
	return result;
}
export async function validateLegacyFile() {
	const file = lessonsPath(resolveStateBaseDir());
	const stat = await statIfPresent(file);
	if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || stat.mode & 0o022))
		throw Error('Invalid legacy memory file.');
	return stat ? file : undefined;
}
async function scan(identity: Identity, allow: boolean) {
	const file = await validateLegacyFile();
	const raw = file ? await readFile(file) : undefined;
	const items = z
		.object({ lessons: z.array(z.unknown()) })
		.parse(raw ? JSON.parse(raw.toString()) : { lessons: [] }).lessons;
	const valid: LessonRecord[] = [];
	const stats = { total: items.length, global: 0, missingScope: 0, other: 0, invalid: 0 };
	const ids = new Set<string>();
	for (const item of items) {
		const parsed = lessonSchema.safeParse(item);
		if (!parsed.success) {
			stats.invalid++;
			continue;
		}
		const lesson = parsed.data;
		if (!lesson.scope) stats.missingScope++;
		else if (lesson.scope === 'global') stats.global++;
		else if (!allow || lesson.scope !== identity.workspace) stats.other++;
		else if (ids.has(lesson.id)) stats.invalid++;
		else {
			ids.add(lesson.id);
			valid.push(lesson);
		}
	}
	return { raw, valid, hash: digest(raw ?? ''), stats: { ...stats, eligible: counts(valid) } };
}
async function inspect(root: string, principal?: Principal) {
	const identity = await resolveIdentity(root, false, principal);
	const { projectId, workspace, source } = identity;
	const state = await binding(identity);
	const mode = !state ? 'unbound' : state.projectId !== projectId ? 'changed' : state.mode;
	const legacy = await scan(identity, !state || state.legacyProject === projectId);
	const runtime = await capabilities();
	let fts = !!runtime?.fts;
	let user: LessonRecord[] = [];
	let project: LessonRecord[] = [];
	let last = 0;
	if (state && mode !== 'changed' && runtime) {
		const users = await openLibrary(identity, 'user');
		try {
			user = records(users.db, 'global');
			fts &&= users.indexed;
		} finally {
			users.db.close();
		}
		const library = await openLibrary(identity, 'project');
		try {
			fts &&= library.indexed;
			project = records(library.db, workspace);
			last = Number(library.db.prepare('SELECT max(event_id) AS id FROM audit').get()?.id ?? 0);
		} finally {
			library.db.close();
		}
	}
	const revision = digest(
		JSON.stringify([workspace, projectId, state, legacy.hash, last, state && identity.store?.userId, principal])
	);
	const view = palaceSchema.parse({
		guidance: mode === 'changed' ? undefined : await guidanceSummary(identity).catch(() => undefined),
		workspace,
		projectId,
		source,
		mode,
		driver: !!runtime,
		stale: mode === 'staged' && state?.snapshot !== legacy.hash,
		fts,
		revision,
		scan: legacy.stats,
		user: counts(user),
		project: counts(project),
		sample: project.slice(0, 8).map((row) => ({ ...row, sources: row.evidence.length })),
	});
	return { identity, state, legacy, view, last };
}
export async function palaceStatus(root: string, principal?: Principal) {
	return (await inspect(root, principal)).view;
}
async function backup(file: string, content: Buffer) {
	if (await privateEntry(file, 'file')) {
		if (!(await readFile(file)).equals(content)) throw Error('Backup verification failed.');
		return;
	}
	await writeFile(file, content, { mode: 0o600, flag: 'wx', flush: true });
	if (!(await readFile(file)).equals(content)) throw Error('Backup verification failed.');
}
function importRows(lib: Library, actor: string, source: string, rows: LessonRecord[]) {
	transaction(lib.db, () => {
		for (const lesson of rows) persist(lib, actor, lesson, source);
		const stored = new Map(records(lib.db, source).map((row) => [row.id, row]));
		for (const lesson of rows) {
			const row = stored.get(lesson.id);
			if (!row || row.kind !== lesson.kind || row.text !== lesson.text)
				throw Error('Imported memory differs from the legacy record. Review before switching.');
		}
	});
}
async function createLibraries(identity: Identity) {
	const users = await openLibrary(identity, 'user', true);
	users.db.close();
	const lib = await openLibrary(identity, 'project', true);
	try {
		transaction(lib.db, () =>
			audit(lib.db, identity.store!.userId, 'bind', identity.workspace, null, identity.projectId)
		);
		return Number(lib.db.prepare('SELECT max(event_id) AS id FROM audit').get()?.id ?? 0);
	} finally {
		lib.db.close();
	}
}

export async function ensureProjectMemory(root: string) {
	const identity = await resolveIdentity(root, true);
	const store = identity.store;
	if (!store || !(await capabilities())) return false;
	return withMemoryLock(async () => {
		const state = await binding(identity);
		if (state) return state.mode === 'active' && state.projectId === identity.projectId;
		const { stats } = await scan(identity, true);
		if (stats.total !== stats.other) return false;
		if (await statIfPresent(store.projectDb)) {
			const { db } = await openLibrary(identity, 'project');
			try {
				// A guidance-only preview may precede the first task.
				if (
					!db.prepare('SELECT 1 FROM guidance LIMIT 1').get() ||
					db.prepare('SELECT 1 FROM memory UNION ALL SELECT 1 FROM audit LIMIT 1').get()
				)
					return false;
			} finally {
				db.close();
			}
		}
		const baseline = await createLibraries(identity);
		await save(store.binding, {
			projectId: identity.projectId,
			legacyProject: identity.projectId,
			mode: 'active',
			baseline,
		});
		return true;
	});
}

export async function managePalace(root: string, action: PalaceOperation, expected: string, principal?: Principal) {
	if (!(await capabilities())) throw Error('SQLite unavailable. Keep the legacy backend.');
	if (action === 'bind' && (await palaceStatus(root, principal)).revision !== expected)
		throw Error('Binding preview expired. Refresh the preview.');
	const initial = await resolveIdentity(root, action === 'bind', principal);
	if (!initial.store) throw Error('Bind the current project first.');
	return withMemoryLock(async () => {
		const { identity, state, legacy, view, last } = await inspect(root, principal);
		const store = identity.store;
		if (!store || store.userId !== initial.store?.userId || view.revision !== expected)
			throw Error('Memory scope or data changed. Refresh the preview.');
		const { projectId, workspace } = identity;
		const actor = store.userId;
		let output: string | undefined;
		if (action === 'bind') {
			if (view.mode !== 'unbound' && view.mode !== 'changed') throw Error('Project already bound.');
			await createLibraries(identity);
			await save(store.binding, { projectId, legacyProject: state?.legacyProject ?? projectId, mode: 'bound' });
		} else {
			if (!state || state.projectId !== projectId) throw Error('Confirm the local directory binding first.');
			const lib = await openLibrary(identity, 'project');
			try {
				if (action === 'migrate') {
					if (state.mode === 'active') throw Error('Roll back before importing again.');
					if (legacy.raw) {
						output = path.join(store.home, 'lessons-' + legacy.hash + '.json');
						await backup(output, legacy.raw);
					}
					importRows(lib, actor, workspace, legacy.valid);
					await save(store.binding, { ...state, mode: 'staged', snapshot: legacy.hash });
				} else if (action === 'enable') {
					if (state.mode !== 'staged' || state.snapshot !== legacy.hash)
						throw Error('Re-run migration and verify the staged records first.');
					await save(store.binding, { ...state, mode: 'active', baseline: last });
				} else {
					if (state.mode !== 'active' && state.mode !== 'staged') throw Error('No migration to roll back.');
					const changes = lib.db
						.prepare('SELECT * FROM audit WHERE event_id>? ORDER BY event_id')
						.all(state.baseline ?? 0);
					output = path.join(store.home, 'rollback-' + projectId + '-' + randomUUID() + '.json');
					await backup(
						output,
						Buffer.from(
							JSON.stringify({
								projectId,
								workspace,
								changes,
								records: records(lib.db, projectId),
								learning: events(lib.db),
								preferences: lib.db
									.prepare(
										"SELECT m.id,m.kind,m.topic_key,r.* FROM memory m JOIN revision r ON m.id=r.memory_id WHERE m.kind IN ('proposal','preference')"
									)
									.all(),
								sources: lib.db.prepare("SELECT * FROM evidence WHERE source_type='explicit'").all(),
								decisions: lib.db.prepare('SELECT * FROM conflict').all(),
							})
						)
					);
					await save(store.binding, { projectId, legacyProject: state.legacyProject, mode: 'rollback' });
				}
			} finally {
				lib.db.close();
			}
		}
		return { action, output, view: await palaceStatus(root, principal) };
	});
}
