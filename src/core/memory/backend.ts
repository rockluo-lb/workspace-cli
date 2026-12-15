import { AppError } from '../shared/errors.js';
import { resolveStateBaseDir, workspaceId } from '../shared/state-paths.js';
import type { LessonRecord } from '../shared/types.js';
import { resolveIdentity } from './identity.js';
import { approvedForBrief, loadLessons, mergeLessons, saveLessons, type LessonCandidate } from './lessons.js';
import { binding, validateLegacyFile, withMemoryLock } from './palace.js';
import { openLibrary, transaction } from './sqlite.js';
import { persist, records, review, type Library } from './store.js';

async function context(root: string) {
	const identity = await resolveIdentity(root);
	if (!identity.store) return;
	const state = await binding(identity);
	if (state && state.projectId !== identity.projectId)
		throw Error('Local directory changed. Confirm the new project with vibe memory bind.');
	return { identity, state };
}

// Dispatch keeps the original JSON selector until retrieval is enabled in M3.
export async function briefLessons(root: string) {
	try {
		const ctx = await context(root);
		if (ctx?.state && ctx.state.legacyProject !== ctx.identity.projectId) return [];
		await validateLegacyFile();
		const rows = await loadLessons(resolveStateBaseDir());
		const scope = workspaceId(root);
		if (!ctx?.state || ctx.state.mode === 'bound' || ctx.state.mode === 'staged')
			return approvedForBrief(rows, scope);
		let scoped = rows.filter((row) => row.scope === scope);
		if (ctx.state.mode === 'active') {
			const current = await listLessons(root);
			const approved = new Set(current.filter((row) => row.status === 'approved').map((row) => row.id));
			scoped = scoped.filter((row) => approved.has(row.id));
		}
		return approvedForBrief(scoped, scope);
	} catch {
		console.warn('Memory unavailable. Skipping optional lessons.');
		return [];
	}
}

async function access<T>(
	root: string,
	write: boolean,
	operation: (rows: LessonRecord[], target?: { lib: Library; actor: string }) => T
) {
	const ctx = await context(root);
	const scope = workspaceId(root);
	if (ctx?.state?.mode === 'active') {
		const lib = await openLibrary(ctx.identity, 'project');
		const run = () => operation(records(lib.db, scope), { lib, actor: ctx.identity.store!.userId });
		try {
			return write ? transaction(lib.db, run) : run();
		} finally {
			lib.db.close();
		}
	}
	if (ctx?.state && ctx.state.legacyProject !== ctx.identity.projectId) {
		if (write) throw Error('Legacy lessons belong to another local directory. Enable the new library first.');
		return operation([]);
	}
	const base = resolveStateBaseDir();
	await validateLegacyFile();
	const all = await loadLessons(base);
	const rows = ctx ? all.filter((item) => item.scope === scope) : all;
	const result = operation(rows);
	if (write) await saveLessons(base, ctx ? [...all.filter((item) => item.scope !== scope), ...rows] : rows);
	return result;
}
export function listLessons(root: string) {
	return access(root, false, (rows) => rows);
}
export async function learnLessons(root: string, key: string, candidates: LessonCandidate[]) {
	await resolveIdentity(root);
	return withMemoryLock(() =>
		access(root, true, (rows, target) => {
			const merged = mergeLessons(rows, key, candidates, !!target);
			if (target) {
				for (const [i, row] of merged.lessons.entries()) {
					if (rows[i]?.evidence.length !== row.evidence.length) persist(target.lib, target.actor, row);
				}
			} else rows.splice(0, rows.length, ...merged.lessons);
			return merged;
		})
	);
}
export async function setLessonStatus(root: string, id: string, status: 'approved' | 'rejected') {
	await resolveIdentity(root);
	return withMemoryLock(() =>
		access(root, true, (rows, target) => {
			if (target) return review(target.lib, target.actor, id, status, workspaceId(root));
			const lesson = rows.find((item) => item.id === id);
			if (!lesson) throw new AppError('STATE_CORRUPTED', `No lesson with id ${id}.`);
			lesson.status = status;
			return lesson;
		})
	);
}
