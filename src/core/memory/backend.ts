import { AppError } from '../shared/errors.js';
import { resolveStateBaseDir, workspaceId } from '../shared/state-paths.js';
import type { LessonRecord } from '../shared/types.js';
import { resolveIdentity, type MemoryTarget } from './identity.js';
import { collect } from './learning-events.js';
import { learningView, revise } from './learning.js';
import { approvedForBrief, lessonId, loadLessons, saveLessons, type LessonCandidate } from './lessons.js';
import { binding, validateLegacyFile, withMemoryLock } from './palace.js';
import { ingest, unsafeInput } from './policy.js';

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

// Keep the JSON selector for legacy mode and explicitly disabled role retrieval.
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
			const eligible = await withMemoryLock(() =>
				access(root, true, (lessons, target) => {
					if (!target) throw Error('Library changed.');
					const available = learningView(root, target.lib.db, target.actor, lessons, true);
					return lessons.filter(
						(lesson, i) =>
							lesson.status === 'approved' && !available[i]?.paused && available[i]?.state !== 'rejected'
					);
				})
			);
			scoped = scoped.filter((row) =>
				eligible.some((lesson) => lesson.id === row.id && lesson.kind === row.kind && lesson.text === row.text)
			);
		}
		return approvedForBrief(scoped, scope);
	} catch {
		console.warn('Memory unavailable. Skipping optional lessons.');
		return [];
	}
}

export async function access<T>(
	root: MemoryTarget,
	write: boolean,
	operation: (rows: LessonRecord[], target?: { lib: Library; actor: string }) => T
) {
	if (typeof root !== 'string') {
		const identity = await resolveIdentity(root.privateRoot, true);
		const lib = await openLibrary(identity, 'user', true);
		const run = () => operation(records(lib.db, 'global'), { lib, actor: identity.store!.userId });
		try {
			return write ? transaction(lib.db, run) : run();
		} finally {
			lib.db.close();
		}
	}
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
export function retrospectiveEvidence(root: string) {
	return access(root, false, (rows, target) => {
		const verified = new Map<string, string[]>();
		if (!target) return { lessons: rows, verified };
		const view = learningView(root, target.lib.db, target.actor, rows);
		for (const item of view) {
			if (!item.paused && item.state !== 'rejected') verified.set(item.id, item.verified);
		}
		return { lessons: rows.filter((row) => verified.has(row.id)), verified };
	});
}

export function listLessons(root: string) {
	return access(root, false, (rows) => rows);
}
export async function learnLessons(root: string, key: string, candidates: LessonCandidate[], activeOnly = false) {
	await resolveIdentity(root);
	return withMemoryLock(() =>
		access(root, true, (rows, target) => {
			if (activeOnly && !target) throw Error('Project library inactive.');
			const result = ingest(root, key, candidates, rows, target);
			const corrections = target ? collect(target.lib.db, target.actor, result.lessons, key, candidates) : [];
			if (target) learningView(root, target.lib.db, target.actor, result.lessons, true);
			return { ...result, corrections };
		})
	);
}
export async function addPrivateLesson(root: string, text: string) {
	if (!text.trim() || unsafeInput(text)) throw Error('Invalid lesson.');
	await resolveIdentity(root, true);
	return withMemoryLock(() =>
		access({ privateRoot: root }, true, (rows, target) => {
			const id = lessonId('review', text);
			if (!target || rows.some((row) => row.id === id)) throw Error('Duplicate lesson.');
			persist(target.lib, target.actor, {
				id,
				kind: 'review',
				text,
				scope: 'global',
				status: 'pending',
				evidence: [{ jiraKey: '私人', source: '手动录入' }],
			});
		})
	);
}
export async function setLessonStatus(
	root: MemoryTarget,
	id: string,
	status: 'approved' | 'rejected',
	revision?: string
) {
	const personal = typeof root !== 'string';
	const directory = personal ? root.privateRoot : root;
	await resolveIdentity(directory, personal);
	if (personal && !revision) throw Error('Missing revision.');
	return withMemoryLock(() =>
		access(root, true, (rows, target) => {
			if (!personal && status === 'approved' && !rows.find((row) => row.id === id)?.knowledge)
				throw Error('项目原始记录需先由宿主使用 vibe memory distill 提炼。');
			if (revision !== undefined || (target && status === 'approved')) {
				if (!target) throw Error('Project library inactive.');
				const item = learningView(directory, target.lib.db, target.actor, rows).find((row) => row.id === id);
				if (
					!item ||
					(revision !== undefined && item.revision !== revision) ||
					(status === 'approved' && (item.paused || item.state === 'rejected'))
				)
					throw Error('Refresh the current lesson before review.');
			}
			if (target)
				return review(target.lib, target.actor, id, status, personal ? 'global' : workspaceId(directory));
			const lesson = rows.find((item) => item.id === id);
			if (!lesson) throw new AppError('STATE_CORRUPTED', `No lesson with id ${id}.`);
			lesson.status = status;
			return lesson;
		})
	);
}

async function activeLibrary<T>(
	root: MemoryTarget,
	write: boolean,
	operation: (rows: LessonRecord[], db: Library['db'], actor: string) => T
) {
	if (typeof root !== 'string') await resolveIdentity(root.privateRoot, true);
	else if ((await context(root))?.state?.mode !== 'active') throw Error('Enable the local memory library first.');
	return withMemoryLock(() =>
		access(root, write, (rows, target) => {
			if (!target) throw Error('Library changed.');
			return operation(rows, target.lib.db, target.actor);
		})
	);
}
export function learning(root: MemoryTarget, check = false) {
	return activeLibrary(root, check, (rows, db, actor) =>
		learningView(typeof root === 'string' ? root : root.privateRoot, db, actor, rows, check).sort(
			(a, b) =>
				Number(b.status === 'pending') - Number(a.status === 'pending') ||
				Number(a.paused) - Number(b.paused) ||
				b.verified.length - a.verified.length ||
				b.tasks.length - a.tasks.length
		)
	);
}
export function reviseLearning(root: MemoryTarget, revision: string, action: string, source?: string) {
	return activeLibrary(root, true, (rows, db, actor) =>
		revise(typeof root === 'string' ? root : root.privateRoot, db, actor, rows, revision, action, source)
	);
}
