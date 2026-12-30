import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { draftSchema, sameKnowledgeTopic, type KnowledgeEdit, type KnowledgeMeta } from '../../contracts/knowledge.js';
import { workspaceId } from '../shared/state-paths.js';
import type { LessonRecord } from '../shared/types.js';
import { access } from './backend.js';
import { digest } from './identity.js';
import { prepareRewrite, readDocument } from './knowledge-document.js';
import { learningView } from './learning.js';
import { knowledgeId } from './lessons.js';
import { withMemoryLock } from './palace.js';
import { normalized, unsafeInput } from './policy.js';
import { audit, persist, review } from './store.js';

function classify(root: string, meta: KnowledgeMeta, rule: string): KnowledgeMeta {
	const { anchor, strategy, target: file, ...rest } = meta;
	const fallback = { ...rest, ...(file && { target: file }), strategy: 'rewrite' as const };
	if (!file || !anchor || !strategy || strategy === 'rewrite') return fallback;
	try {
		const proposal = { ...meta, documentHash: digest(readDocument(root, file).body) };
		prepareRewrite(root, file, '', { meta: proposal, rule });
		return proposal;
	} catch {
		return fallback;
	}
}

function ruleLine(text: string) {
	return text
		.trim()
		.replace(/^[-*+]\s+/u, '')
		.replace(/。$/u, '')
		.replace(/^\*\*(.+)\*\*$/u, '$1')
		.trim();
}

function matchCandidate(rows: LessonRecord[], scope: string, meta: KnowledgeMeta, text: string) {
	const exact = knowledgeId(scope, meta, text);
	const previous = rows.find((row) => row.id === exact);
	if (previous) return { id: exact, previous };
	const line = ruleLine(text);
	const equivalent = rows.find(
		(r) =>
			r.knowledge?.category === meta.category &&
			r.knowledge.module === meta.module &&
			normalized(r.knowledge.scenario) === normalized(meta.scenario) &&
			ruleLine(r.text) === line
	);
	return { id: equivalent?.id ?? exact, previous: equivalent };
}

function conflicts(previous: LessonRecord, meta: KnowledgeMeta, rule: string) {
	return (
		previous.knowledge?.boundary !== meta.boundary ||
		previous.knowledge?.verification !== meta.verification ||
		ruleLine(previous.text) !== ruleLine(rule)
	);
}

export function distill(root: string, input: unknown, dryRun = false) {
	const drafts = z.array(draftSchema).max(50).parse(input);
	return withMemoryLock(() =>
		access(root, !dryRun, (rows, target) => {
			if (!target) throw Error('Active project library required.');
			const { lib, actor } = target;
			const items = learningView(root, lib.db, actor, rows);
			const documents = lib.db.prepare('SELECT file,content FROM guidance WHERE kind=?').all('rule');
			return drafts.map(({ rule, sources, ...fields }) => {
				if (unsafeInput(rule, ...Object.values(fields))) throw Error('Unsafe knowledge.');
				const knowledge = classify(root, fields, rule);
				const evidence = [...new Set(sources)].flatMap((source) => {
					const item = items.find((row) => row.id === source);
					if (
						!item ||
						item.knowledge ||
						item.status === 'rejected' ||
						item.paused ||
						item.state === 'rejected'
					)
						throw Error('Unavailable evidence: ' + source);
					return item.tasks.map((jiraKey) => ({ jiraKey, source }));
				});
				const covered = documents.find((doc) =>
					String(doc.content)
						.split('\n')
						.some((line) => ruleLine(line) === ruleLine(rule))
				);
				if (covered && knowledge.strategy !== 'replace') return { outcome: 'covered', file: covered.file };
				const { id, previous } = matchCandidate(rows, workspaceId(root), knowledge, rule);

				if (previous && (!previous.knowledge || previous.status === 'rejected'))
					return { id, outcome: 'skipped' };
				if (previous && conflicts(previous, knowledge, rule)) return { id, outcome: 'conflict' };
				const related = rows
					.filter(
						(r) =>
							r.id !== id &&
							r.status !== 'rejected' &&
							r.knowledge &&
							sameKnowledgeTopic(r.knowledge, knowledge)
					)
					.map((r) => r.id);
				const refresh =
					previous?.status === 'pending' &&
					fields.strategy &&
					previous.text === rule &&
					!isDeepStrictEqual(previous.knowledge, knowledge);
				if (refresh && previous) {
					previous.knowledge = knowledge;
					if (!dryRun)
						lib.db
							.prepare('UPDATE revision SET applies_to=? WHERE memory_id=? AND version=1')
							.run(JSON.stringify(knowledge), id);
				}
				const added = evidence.filter(
					(e) => !previous?.evidence.some((old) => old.source === e.source && old.jiraKey === e.jiraKey)
				);
				if (!added.length)
					return {
						id,
						outcome: refresh ? 'updated' : 'duplicate',
						strategy: previous?.knowledge?.strategy ?? 'rewrite',
					};
				const lesson: LessonRecord = previous ?? {
					id,
					kind: 'review' as const,
					status: 'pending' as const,
					scope: workspaceId(root),
					text: rule,
					knowledge,
					evidence: [],
				};
				lesson.evidence.push(...added);
				if (!previous) rows.push(lesson);
				if (!dryRun) persist(lib, actor, lesson);
				return {
					id,
					strategy: lesson.knowledge?.strategy ?? 'rewrite',
					outcome: previous ? 'merged' : 'pending',
					...(related.length ? { related } : {}),
				};
			});
		})
	);
}

export function editAndApprove(root: string, revision: string, fields: KnowledgeEdit) {
	return withMemoryLock(() =>
		access(root, true, (rows, target) => {
			if (!target || unsafeInput(...Object.values(fields))) throw Error('Invalid knowledge.');
			const { lib, actor } = target;
			const items = learningView(root, lib.db, actor, rows);
			const item = items.find((i) => i.revision === revision);
			if (
				!item?.knowledge ||
				item.status !== 'pending' ||
				item.knowledge.published ||
				item.paused ||
				item.state === 'rejected'
			)
				throw Error('Refresh the candidate.');
			const original = rows.find((row) => row.id === item.id)!;
			const { rule, ...meta } = fields;
			const knowledge: KnowledgeMeta = {
				...meta,
				category: item.knowledge.category,
				module: item.knowledge.module,
				strategy: 'rewrite',
				...(item.knowledge.target && { target: item.knowledge.target }),
			};
			const scope = workspaceId(root);
			const { id, previous } = matchCandidate(rows, scope, knowledge, rule);
			if (id !== original.id) {
				if (previous) throw Error('Duplicate knowledge.');
				persist(lib, actor, { ...original, id, text: rule, knowledge });
				review(lib, actor, original.id, 'rejected', scope);
			} else {
				const result = lib.db
					.prepare('UPDATE revision SET text=?,applies_to=?,content_hash=? WHERE memory_id=? AND version=1')
					.run(rule, JSON.stringify(knowledge), digest(JSON.stringify([original.kind, rule])), id);
				if (!result.changes) throw Error('Missing candidate.');
			}
			audit(lib.db, actor, 'edit', id, revision, digest(JSON.stringify(fields)));
			return review(lib, actor, id, 'approved', scope);
		})
	);
}
