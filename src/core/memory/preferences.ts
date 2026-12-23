import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { choices, preferencesSchema, proposal, type Preferences } from '../../contracts/preferences.js';
import { resolveWorkspaceStateDir } from '../shared/state-paths.js';
import { FileTaskStore } from '../state/task-store.js';
import { digest, resolveIdentity, type MemoryTarget } from './identity.js';
import { binding, withMemoryLock } from './palace.js';
import { normalized, unsafeInput } from './policy.js';
import { openLibrary, transaction, type Db } from './sqlite.js';
import { audit } from './store.js';

type Context = {
	indexed: boolean;
	userIndexed: boolean;
	user: Db;
	db: Db;
	scope: 'project' | 'user';
	actor: string;
	projectId: string;
};
type Input = z.infer<typeof proposal>;
const hash = (...args: unknown[]) => digest(JSON.stringify(args));
const stale = () => Error('Memory decision expired or outside this directory. Refresh preferences.');
async function locked<T>(root: MemoryTarget, fn: () => Promise<T>) {
	const personal = typeof root !== 'string';
	const identity = await resolveIdentity(personal ? root.privateRoot : root, personal);
	if (!identity.store) throw Error('Enable the local memory library first.');
	return withMemoryLock(fn);
}
async function libraries<T>(root: MemoryTarget, fn: (ctx: Context) => T) {
	const personal = typeof root !== 'string';
	const identity = await resolveIdentity(personal ? root.privateRoot : root, personal);
	if (personal && identity.store) {
		const lib = await openLibrary(identity, 'user', true);
		try {
			return fn({
				db: lib.db,
				user: lib.db,
				scope: 'user',
				actor: identity.store.userId,
				projectId: 'user',
				indexed: lib.indexed,
				userIndexed: lib.indexed,
			});
		} finally {
			lib.db.close();
		}
	}
	const state = await binding(identity);
	if (!identity.store || state?.mode !== 'active' || state.projectId !== identity.projectId)
		throw Error('Enable the local memory library first.');
	const { db: user, indexed: userIndexed } = await openLibrary(identity, 'user');
	try {
		const { db: project, indexed } = await openLibrary(identity, 'project');
		try {
			return fn({
				db: project,
				scope: 'project',
				indexed,
				userIndexed,
				user,
				actor: identity.store.userId,
				projectId: identity.projectId,
			});
		} finally {
			project.close();
		}
	} finally {
		user.close();
	}
}

const rowSchema = proposal.omit({ source: true }).extend({
	id: z.string(),
	version: z.number(),
	time: z.string(),
	sources: z.array(z.string()),
	archived: z.boolean(),
	run: z.string().optional(),
});
type Row = z.infer<typeof rowSchema>;
function entries(db: Db, kind: 'proposal' | 'preference') {
	const rows = db
		.prepare(
			`SELECT m.id,m.topic_key AS topic,r.version,r.text AS value,r.applies_to,r.created_at AS time,r.value_json
 FROM memory m JOIN revision r ON r.memory_id=m.id WHERE m.kind=? ORDER BY r.rowid DESC`
		)
		.all(kind);
	const sources = db.prepare('SELECT source_ref FROM evidence WHERE memory_id=? AND version=? ORDER BY rowid');
	return rows.map(({ applies_to, value_json, ...row }) =>
		rowSchema.parse({
			...row,
			...JSON.parse(String(value_json)),
			role: applies_to,
			sources: sources.all(String(row.id), Number(row.version)).map((e) => e.source_ref),
		})
	);
}
function snapshot(ctx: Context, proposals = entries(ctx.db, 'proposal')): Preferences {
	const history: Preferences['history'] = [];
	const libraries = ctx.scope === 'user' ? [ctx.user] : [ctx.user, ctx.db];
	for (const scope of ['project', 'user'] as const) {
		if (scope === 'project' && ctx.scope === 'user') continue;
		const seen = new Set<string>();
		for (const row of entries(scope === 'user' ? ctx.user : ctx.db, 'preference')) {
			const current = !seen.has(row.id);
			seen.add(row.id);
			history.push({
				...row,
				scope,
				current,
				undo: current && !row.archived ? hash('undo', ctx.actor, ctx.projectId, scope, row) : undefined,
			});
		}
	}
	const pending: Preferences['pending'] = [];
	const decisions: Preferences['decisions'] = [];
	for (const row of proposals) {
		// A user decision lives entirely in the user transaction. Only opaque references cross libraries.
		const receipts = libraries.flatMap((db) =>
			db.prepare('SELECT resolution,reason FROM conflict WHERE right_ref=? ORDER BY rowid DESC').all(row.id)
		);
		for (const receipt of receipts)
			decisions.push({
				id: row.id,
				choice: String(receipt.resolution),
				time: String(receipt.reason),
				topic: row.topic,
				task: row.task,
			});
		if (receipts.some((r) => r.resolution !== 'defer')) continue;
		const previous = history.filter(
			(h) =>
				h.current &&
				!h.archived &&
				h.topic === row.topic &&
				(h.role === row.role || h.role === 'all' || row.role === 'all')
		);
		const options = choices.options.filter(
			(choice) =>
				(choice !== 'once' || (row.task && row.run)) && (ctx.scope === 'project' || choice !== 'project')
		);
		const versions = history.filter((h) => h.current && h.topic === row.topic).map((h) => [h.id, h.version]);
		const revision = hash('resolve', ctx.actor, ctx.projectId, row, previous, versions, options, receipts);
		pending.push({
			...row,
			previous,
			options,
			revision,
			deferred: !!receipts.length,
			conflict: previous.some((p) => normalized(p.value) !== normalized(row.value)),
		});
	}
	return preferencesSchema.parse({
		pending,
		history,
		decisions: decisions.sort((a, b) => b.time.localeCompare(a.time)),
	});
}
export function preferences(root: MemoryTarget) {
	return locked(root, () => libraries(root, snapshot));
}
// Re-read the binding under the same lock as review and rollback. Never return an open library.
export function withRecallSources<T>(
	root: MemoryTarget,
	task: string | undefined,
	run: string | undefined,
	select: (ctx: Context, view: Preferences, once: Row[]) => T
) {
	return locked(root, () =>
		libraries(root, (ctx) => {
			const proposals = entries(ctx.db, 'proposal');
			const view = snapshot(ctx, proposals);
			const once: Row[] = [];
			if (task && run) {
				const byId = new Map(proposals.map((row) => [row.id, row]));
				// Keep most recent decisions first, regardless of proposal creation order.
				for (const decision of view.decisions) {
					if (decision.task !== task || decision.choice !== 'once') continue;
					const row = byId.get(decision.id);
					if (row?.task === task && row.run === run) once.push(row);
				}
			}
			return select(ctx, view, once);
		})
	);
}
function append(db: Db, actor: string, kind: 'proposal' | 'preference', row: Row) {
	const { id, topic, role, value, version, time, archived, task, run } = row;
	const status = kind === 'proposal' ? 'pending' : archived ? 'archived' : 'approved';
	if (version === 1) db.prepare('INSERT INTO memory VALUES(?,?,?,?,?,?)').run(id, kind, topic, version, status, time);
	else if (
		!db
			.prepare('UPDATE memory SET active_version=?,status=? WHERE id=? AND active_version=? AND kind=?')
			.run(version, status, id, version - 1, kind).changes
	)
		throw stale();
	const content = hash(topic, role, value, archived);
	db.prepare('INSERT INTO revision VALUES(?,?,?,?,?,?,?)').run(
		id,
		version,
		value,
		JSON.stringify({ archived, task, run }),
		role,
		content,
		time
	);
	for (const source of row.sources) evidence(db, id, version, source, hash(id, version, source));
	audit(db, actor, archived ? 'archive' : kind, id, version > 1 ? String(version - 1) : null, content);
}
function evidence(db: Db, id: string, version: number, source: string, key: string) {
	db.prepare(
		"INSERT INTO evidence(memory_id,version,source_type,source_ref,digest,outcome) VALUES(?,?,'explicit',?,?,'source')"
	).run(id, version, source, key);
}
async function taskContext(root: MemoryTarget, task?: string) {
	if (!task) return {};
	if (typeof root !== 'string') throw stale();
	const progress = await new FileTaskStore(resolveWorkspaceStateDir(root)).loadProgress(task);
	if (!progress || progress.jiraKey !== task) throw Error('Unknown task in this directory.');
	return { task, run: progress.runId ?? progress.portable?.runId };
}
export async function propose(root: MemoryTarget, raw: unknown) {
	const parsed = proposal.safeParse(raw);
	if (!parsed.success)
		throw Error('Invalid proposal. Supply topic, value, source and an optional role or local task.');
	const input = parsed.data;
	const { topic, role, value, source, task } = input;
	const reason = !value ? 'empty' : unsafeInput(topic, value, source) ? 'unsafe' : undefined;
	const context = reason ? {} : await taskContext(root, task);
	return locked(root, () =>
		libraries(root, (ctx) =>
			transaction(ctx.db, () => {
				const db = ctx.db;
				const drop = (code: string) => {
					audit(db, ctx.actor, 'DROP:' + code, 'proposal', null, null);
					return { outcome: 'DROP', reason: code };
				};
				if (reason) return drop(reason);
				const event = hash(ctx.projectId, topic, role, normalized(value), source, context);
				if (db.prepare("SELECT 1 FROM evidence WHERE source_type='explicit' AND digest=?").get(event))
					return drop('duplicate');
				const view = snapshot(ctx);
				const match = (row: Pick<Input, 'topic' | 'role' | 'value'>) =>
					row.topic === topic && row.role === role && normalized(row.value) === normalized(value);
				const previous = entries(db, 'proposal').filter(
					(p) => match(p) && p.task === task && p.run === context.run
				);
				if (previous.some((p) => view.decisions.some((d) => d.id === p.id && d.choice === 'keep')))
					return drop('rejected');
				const same = previous.find((p) => view.pending.some((item) => item.id === p.id));
				const active = view.history.find((p) => p.scope === ctx.scope && p.current && !p.archived && match(p));
				const target = same ?? active;
				if (target) {
					evidence(db, target.id, target.version, source, event);
					audit(db, ctx.actor, 'MERGE', target.id, null, event);
					return { outcome: 'MERGE', id: target.id };
				}
				const id = randomUUID();
				append(db, ctx.actor, 'proposal', {
					...context,
					id,
					topic,
					role,
					value,
					version: 1,
					archived: false,
					time: new Date().toISOString(),
					sources: [],
				});
				evidence(db, id, 1, source, event);
				const item = snapshot(ctx).pending.find((p) => p.id === id)!;

				return { outcome: item.conflict ? 'DEFER' : 'ACCEPT', item };
			})
		)
	);
}

export async function resolveProposal(root: MemoryTarget, revision: string, choice: z.infer<typeof choices>) {
	if (!choices.safeParse(choice).success) throw stale();
	return locked(root, async () => {
		const candidate = await libraries(root, (ctx) => {
			const pending = snapshot(ctx).pending.find((p) => p.revision === revision);
			if (!pending || !pending.options.includes(choice)) throw stale();
			return entries(ctx.db, 'proposal').find((p) => p.id === pending.id)!;
		});
		const current = await taskContext(root, candidate.task);
		if (current.run !== candidate.run) throw stale();
		return libraries(root, (ctx) => {
			const db = choice === 'user' ? ctx.user : ctx.db;
			return transaction(db, () => {
				const view = snapshot(ctx);
				const item = view.pending.find((p) => p.revision === revision);
				if (!item || item.id !== candidate.id) throw stale();
				const time = new Date().toISOString();
				if (choice === 'project' || choice === 'user') {
					const old = view.history.find(
						(h) => h.current && h.scope === choice && h.topic === item.topic && h.role === item.role
					);
					append(db, ctx.actor, 'preference', {
						topic: item.topic,
						role: item.role,
						value: item.value,
						id: old?.id ?? randomUUID(),
						version: (old?.version ?? 0) + 1,
						time,
						archived: false,
						sources: choice === 'user' ? ['confirmation:' + item.id] : item.sources,
					});
				}
				db.prepare('INSERT INTO conflict VALUES(?,?,?,?,?,?,?,?)').run(
					randomUUID(),
					JSON.stringify(item.previous.map((p) => [p.id, p.version])),
					item.id,
					revision,
					choice === 'defer' ? 'pending' : 'closed',
					choice,
					ctx.actor,
					time
				);
				audit(db, ctx.actor, 'resolve:' + choice, item.id, revision, null);
				return { choice, topic: item.topic, task: item.task, revision };
			});
		});
	});
}
export function undoPreference(root: MemoryTarget, revision: string) {
	return locked(root, () =>
		libraries(root, (ctx) => {
			if (!revision) throw stale();
			const entry = snapshot(ctx).history.find((row) => row.undo === revision);
			if (!entry) throw stale();
			const db = entry.scope === 'user' ? ctx.user : ctx.db;
			return transaction(db, () => {
				const old = entries(db, 'preference').find(
					(row) => row.id === entry.id && row.version === entry.version - 1
				);
				const time = new Date().toISOString();
				const version = entry.version + 1;
				append(db, ctx.actor, 'preference', {
					id: entry.id,
					topic: entry.topic,
					role: entry.role,
					value: old?.value ?? '',
					archived: old?.archived ?? true,
					version,
					time,
					sources: ['undo:' + entry.version],
				});
				audit(db, ctx.actor, 'undo', entry.id, revision, hash(entry.id, version));
				return { topic: entry.topic, scope: entry.scope, version };
			});
		})
	);
}
