import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { learningAction, type LearningEvent, type LearningItem } from '../../contracts/learning.js';
import type { LessonRecord } from '../shared/types.js';
import { digest } from './identity.js';
import { publishedRule } from './knowledge-document.js';
import { appendEvent, events } from './learning-events.js';
import { unsafeInput } from './policy.js';
import type { Db } from './sqlite.js';

function localFile(root: string, file: string) {
	if (!file || path.isAbsolute(file) || file.includes('\\') || unsafeInput(file)) return;
	const parts = file.split('/');
	if (parts.some((part) => ['', '.', '..', '.git'].includes(part.toLowerCase()))) return;
	let current = root;
	try {
		for (const part of parts) {
			current = path.join(current, part);
			if (lstatSync(current).isSymbolicLink()) return;
		}
		const stat = lstatSync(current);
		if (stat.isFile()) return { current, size: stat.size };
	} catch {
		return;
	}
}
function dependency(root: string, name: string) {
	if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name)) return;
	const manifest = localFile(root, 'package.json');
	if (!manifest || manifest.size > 1024 * 1024) return;
	try {
		const json = JSON.parse(readFileSync(manifest.current, 'utf8'));
		for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
			const version = json[group]?.[name];
			if (typeof version === 'string' && /^[0-9A-Za-z.*~^<>=| +_-]{1,100}$/.test(version)) return version;
		}
	} catch {
		return;
	}
}
function project(root: string, lesson: LessonRecord, history: LearningEvent[], actor: string): LearningItem {
	const blocked: string[] = [];
	let paused = false;
	let state: LearningItem['state'] = 'observing';
	let distill = false;
	const verified: string[] = [];
	for (const event of history) {
		switch (event.action) {
			case 'track-file':
				// Automatically observed files identify evidence, not prerequisites on every checkout.
				if (!event.task && !localFile(root, event.source)) blocked.push('file: ' + event.source);
				break;
			case 'track-dependency':
				if (dependency(root, event.source) !== event.detail)
					blocked.push('dependency: ' + event.source + ' ' + event.detail);
				break;
			case 'pause':
				if (
					event.source
						.split(', ')
						.every((reason) =>
							history.some((e) => e.action === 'track-file' && e.task && reason === 'file: ' + e.source)
						)
				)
					break;
				paused = true;
				break;
			case 'counterexample':
				paused = true;
				break;
			case 'restore':
				paused = false;
				break;
			case 'verified':
				verified.push(event.task);
				break;
			case 'distill':
				distill = true;
				break;
			case 'correction':
			case 'undo':
				state = 'pending';
				break;
			case 'accept':
				state = 'accepted';
				break;
			case 'reject':
				state = 'rejected';
				break;
		}
	}
	const linked = lesson.knowledge?.published ? publishedRule(root, lesson.knowledge) : undefined;
	if (lesson.knowledge?.published && !linked) blocked.push('项目章节已变化或当前工作区不可见，请核对原文');
	const actions: LearningItem['actions'] = [];
	if (!blocked.length && paused) actions.push('restore');
	if (!paused && !blocked.length) {
		actions.push('counterexample', 'track-file', 'track-dependency');
		if (state === 'pending' && lesson.status !== 'rejected') actions.push('accept', 'reject');
	}
	if (state === 'accepted' || state === 'rejected') actions.push('undo');
	const revision = digest(JSON.stringify(['learning-v1', actor, lesson, history, blocked, actions]));
	return {
		id: lesson.id,
		kind: lesson.kind,
		...(lesson.knowledge && { knowledge: lesson.knowledge }),
		status: lesson.status,
		text: lesson.knowledge?.published ? (linked ?? '当前无法复用该章节') : lesson.text,
		suggestion: lesson.evidence.find((e) => e.suggestion)?.suggestion,
		tasks: [...new Set(lesson.evidence.map((e) => e.jiraKey))],
		sources: lesson.evidence.map((e) => e.source),
		verified,
		state,
		distill,
		paused: paused || !!blocked.length,
		blocked,
		history,
		revision,
		actions,
	};
}
export function learningIndex(db: Db, ids?: string[]) {
	const index = new Map<string, LearningEvent[]>();
	for (const event of events(db, ids)) {
		const history = index.get(event.id);
		if (history) history.push(event);
		else index.set(event.id, [event]);
	}
	return index;
}

export function learningItem(
	root: string,
	db: Db,
	actor: string,
	lesson: LessonRecord,
	history: LearningEvent[],
	check: boolean
) {
	const item = project(root, lesson, history, actor);
	if (check && item.blocked.length && !lesson.knowledge?.published) {
		const last = history.filter((e) => ['pause', 'restore', 'counterexample'].includes(e.action)).at(-1);
		if (
			!last ||
			last.action === 'restore' ||
			(last.action === 'pause' && last.source !== item.blocked.join(', '))
		) {
			appendEvent(db, actor, history, lesson.id, 'pause', item.blocked.join(', '));
			return project(root, lesson, history, actor);
		}
	}
	return item;
}

export function learningView(root: string, db: Db, actor: string, rows: LessonRecord[], check = false) {
	const index = learningIndex(db);
	const items = rows.map((lesson) => learningItem(root, db, actor, lesson, index.get(lesson.id) ?? [], check));
	const available = new Set(
		items
			.filter((i) => !i.knowledge && !i.paused && i.status !== 'rejected' && i.state !== 'rejected')
			.map((i) => i.id)
	);
	for (const item of items) {
		if (!item.knowledge || item.status !== 'pending') continue;
		if (item.sources.some((source) => /^[a-f0-9]{12}$/.test(source) && !available.has(source))) {
			item.paused = true;
			item.blocked.push('原始依据已不可用，请重新核对来源。');
			item.revision = digest(JSON.stringify([item.revision, item.blocked]));
		}
	}
	return items;
}
export function revise(
	root: string,
	db: Db,
	actor: string,
	rows: LessonRecord[],
	revision: string,
	input: string,
	source?: string
) {
	const action = learningAction.parse(input);
	const item = learningView(root, db, actor, rows).find((row) => row.revision === revision);
	if (!item || !item.actions.includes(action))
		throw Error('Learning action unavailable or stale. Refresh memory learning.');
	let detail = '';
	if (action === 'track-file' || action === 'track-dependency' || action === 'counterexample') {
		if (!source?.trim() || unsafeInput(source) || source.length > 240)
			throw Error('Provide a safe local source reference.');
		if (item.history.some((e) => e.action === action && e.source === source))
			throw Error('Source already recorded.');
		if (action === 'track-file' && !localFile(root, source))
			throw Error('Expected a regular file inside this directory.');
		if (action === 'track-dependency') {
			const current = dependency(root, source);
			if (!current) throw Error('Expected a versioned dependency in the local package.json.');
			detail = current;
		}
		if (action === 'counterexample' && !/^[\p{L}\p{N}_.:#-]+$/u.test(source))
			throw Error('Use an evidence identifier, not a description.');
	} else if (source !== undefined) throw Error('This action takes no source.');
	appendEvent(db, actor, item.history, item.id, action, source ?? 'local-confirmation', '', detail);
	return project(
		root,
		rows.find((r) => r.id === item.id)!,
		item.history,
		actor
	);
}
