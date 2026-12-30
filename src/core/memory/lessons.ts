import fs from 'fs-extra';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ExecutionPlan, LessonKind, LessonRecord } from '../shared/types.js';

import { digest } from './identity.js';
import { normalized } from './terms.js';

export function knowledgeId(scope: string, knowledge: NonNullable<LessonRecord['knowledge']>, rule: string) {
	return digest(
		JSON.stringify([
			'knowledge',
			scope,
			knowledge.category,
			...(knowledge.module ? [knowledge.module] : []),
			normalized(knowledge.scenario),
			normalized(rule),
		])
	).slice(0, 12);
}

export interface LessonCandidate {
	knowledge?: LessonRecord['knowledge'];
	file?: string;
	verifiedBy?: string;
	suggestion?: string;
	kind: LessonKind;
	text: string;
	source: string;
	/** 'global' applies in every repo; a workspace id limits the lesson to one repo. */
	scope: string;
}

type Lesson = LessonRecord;

const APPROVED_BRIEF_LIMIT = 8;
export const GLOBAL_LESSON_SCOPE = 'global';

/** Lessons written before scopes existed were global; keep that meaning for old data. */
export function lessonScope(lesson: Lesson): string {
	return lesson.scope ?? GLOBAL_LESSON_SCOPE;
}

export function lessonId(kind: LessonKind, text: string, scope = GLOBAL_LESSON_SCOPE): string {
	const normalized = text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
	const prefix = scope === GLOBAL_LESSON_SCOPE ? '' : scope + '\n';
	return createHash('sha1')
		.update(prefix + `${kind}\n${normalized}`)
		.digest('hex')
		.slice(0, 12);
}

export function latestHandoffByStep(log: string): Array<{ stepId: number; text: string }> {
	const latest = new Map<number, string>();
	for (const chunk of log.split(/^## step /m).slice(1)) {
		const breakAt = chunk.indexOf('\n');
		const stepId = Number(breakAt === -1 ? chunk : chunk.slice(0, breakAt));
		const text = (breakAt === -1 ? '' : chunk.slice(breakAt + 1)).trim();
		if (Number.isInteger(stepId) && text.length > 0) {
			latest.set(stepId, text);
		}
	}
	return [...latest.entries()].sort((a, b) => a[0] - b[0]).map(([stepId, text]) => ({ stepId, text }));
}

export function renderHandoff(entries: Array<{ stepId: number; text: string }>): string {
	if (entries.length === 0) {
		return '';
	}
	return entries.map((entry) => `### Step ${entry.stepId}\n\n${entry.text.slice(0, 400)}`).join('\n\n');
}

// Operational summaries are useful to the next worker but are not reusable lessons.
export const automaticHandoff = '[step checks]';

export function candidatesFromTask(
	jiraKey: string,
	plan: ExecutionPlan,
	handoffLog: string,
	workspaceId: string
): LessonCandidate[] {
	const decisions = (plan.decisions ?? []).map((decision) => ({
		kind: 'decision' as const,
		text: `${decision.question} → ${decision.answer}`,
		source: `${jiraKey} plan.decisions`,
		scope: workspaceId,
	}));
	const notes = latestHandoffByStep(handoffLog)
		.filter((entry) => !entry.text.startsWith(automaticHandoff))
		.map((entry) => ({
			kind: 'review' as const,
			text: entry.text,
			source: `${jiraKey} logs/handoff.md step ${entry.stepId}`,
			scope: workspaceId,
		}));
	return [...decisions, ...notes];
}

export function mergeLessons(
	existing: Lesson[],
	jiraKey: string,
	candidates: LessonCandidate[],
	matchContent = false
): { lessons: Lesson[]; created: number; merged: number } {
	const lessons = existing.map((lesson) => ({ ...lesson, evidence: [...lesson.evidence] }));
	let created = 0;
	let merged = 0;
	for (const candidate of candidates) {
		const text = candidate.text.trim();
		if (text.length === 0) {
			continue;
		}
		const id = candidate.knowledge
			? knowledgeId(candidate.scope, candidate.knowledge, text)
			: lessonId(candidate.kind, text, candidate.scope);
		const legacyId = lessonId(candidate.kind, text);
		const found = candidate.knowledge
			? lessons.find((l) => l.id === id && l.knowledge && l.scope === candidate.scope)
			: lessons.find(
					(lesson) =>
						!lesson.knowledge &&
						lessonScope(lesson) === candidate.scope &&
						(lesson.id === id ||
							lesson.id === legacyId ||
							(matchContent && lessonId(lesson.kind, lesson.text) === legacyId))
				);
		const evidence = {
			jiraKey,
			source: candidate.source,
			...(candidate.suggestion && { suggestion: candidate.suggestion }),
		};
		if (!found) {
			lessons.push({
				id,
				kind: candidate.kind,
				...(candidate.knowledge && { knowledge: candidate.knowledge }),
				text,
				status: 'pending',
				scope: candidate.scope,
				evidence: [evidence],
			});
			created += 1;
			continue;
		}
		if (found.status === 'rejected') {
			continue;
		}
		if (
			!found.evidence.some(
				(item) =>
					item.jiraKey === jiraKey &&
					item.source === candidate.source &&
					item.suggestion === evidence.suggestion
			)
		) {
			found.evidence.push(evidence);
			merged += 1;
		}
	}
	return { lessons, created, merged };
}

export function approvedForBrief(lessons: Lesson[], workspaceId: string): Lesson[] {
	const rank: Record<LessonKind, number> = { decision: 0, review: 1, finding: 2, files: 3 };
	return lessons
		.filter(
			(lesson) =>
				lesson.status === 'approved' &&
				lesson.knowledge?.category !== '验证' &&
				(lessonScope(lesson) === GLOBAL_LESSON_SCOPE || lessonScope(lesson) === workspaceId)
		)
		.sort((a, b) => rank[a.kind] - rank[b.kind])
		.slice(0, APPROVED_BRIEF_LIMIT)
		.map((lesson) =>
			lesson.kind === 'finding'
				? {
						...lesson,
						text:
							'Avoid: ' +
							lesson.text +
							' — ' +
							(lesson.evidence[0]?.suggestion ?? 'Review the original finding'),
					}
				: lesson
		);
}

export function lessonsPath(stateBaseDir: string): string {
	return path.join(stateBaseDir, 'lessons.json');
}

export async function loadLessons(stateBaseDir: string): Promise<Lesson[]> {
	const filePath = lessonsPath(stateBaseDir);
	if (!(await fs.pathExists(filePath))) {
		return [];
	}
	const raw = (await fs.readJson(filePath)) as { lessons?: Lesson[] };
	return raw.lessons ?? [];
}

export async function saveLessons(stateBaseDir: string, lessons: Lesson[]): Promise<void> {
	await fs.ensureDir(stateBaseDir);
	const file = lessonsPath(stateBaseDir);
	const temp = file + '.' + randomUUID();
	await fs.writeFile(temp, JSON.stringify({ lessons }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
	await fs.rename(temp, file);
}
