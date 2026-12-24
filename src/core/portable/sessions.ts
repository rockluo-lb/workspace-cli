import fs from 'fs-extra';
import path from 'node:path';
import { devOwner } from '../../contracts/dev.js';
import { briefSchema, type RoleBrief } from '../contracts/brief-schema.js';
import type { DevSession, ResumeResult } from '../shared/types.js';
import { hash } from './artifacts.js';
import { requiredSources } from './brief.js';

export interface Assignment {
	sessionId: string;
	dispatchedAt: string;
	brief: RoleBrief;
	cancelled: boolean;
}
export async function readAssignments(taskDir: string, runId: string) {
	const attempts = path.join(taskDir, 'attempts');
	const entries: Assignment[] = [];
	for (const id of await fs.readdir(attempts)) {
		const dir = path.join(attempts, id);
		const file = path.join(dir, 'dispatch.json');
		if (!(await fs.pathExists(file))) continue;
		const { sessionId, dispatchedAt } = (await fs.readJson(file)) as Pick<Assignment, 'sessionId' | 'dispatchedAt'>;
		const raw = await fs.readFile(path.join(dir, 'brief.json'), 'utf8');
		if (hash(raw) !== (await fs.readJson(path.join(dir, 'envelope.json'))).briefHash)
			throw Error('Brief content changed after assembly');
		const brief = briefSchema.parse(JSON.parse(raw));
		if (brief.runId !== runId) continue;
		entries.push({
			sessionId,
			dispatchedAt,
			brief,
			cancelled: await fs.pathExists(path.join(dir, 'cancelled.json')),
		});
	}
	return entries.sort((a, b) => b.dispatchedAt.localeCompare(a.dispatchedAt));
}

export function assertSessionAvailable(
	assignments: Assignment[],
	sessionId: string,
	infraSession?: string,
	next?: RoleBrief
) {
	if (infraSession === sessionId && (next?.role !== 'coding' || devOwner(next.step) !== 'infra'))
		throw Error('Infrastructure research session is reserved for infra');

	for (const entry of assignments) {
		if (entry.sessionId !== sessionId) continue;
		const { brief } = entry;
		if (next?.role === 'coding' && brief.role === 'coding' && devOwner(next.step) === devOwner(brief.step))
			continue;
		if (next?.role === 'verify' && brief.role === 'verify' && !entry.cancelled) continue;
		if (next && isReview(next.role) && isReview(brief.role)) continue;
		throw Error('Use a fresh worker session; cannot share a session across roles');
	}
}

// The latest dispatch for this owner supersedes older sessions, including after cancellation.
export function selectDev(step: { dev?: string }, assignments: Assignment[], infraSession?: string) {
	const owner = devOwner(step);
	const previous = assignments.find((a) => a.brief.role === 'coding' && devOwner(a.brief.step) === owner);
	const sessionId = previous?.sessionId ?? (owner === 'infra' ? infraSession : undefined);
	const session: DevSession = sessionId
		? { owner, sessionId, action: previous?.cancelled ? 'REPLACE' : 'RESUME' }
		: { owner, action: 'CREATE' };
	return { previous, session };
}

export function reviewWorker(role: ResumeResult['actionKind'], sessionId?: string): DevSession | undefined {
	if (role === 'verify') return { owner: 'verify', action: 'CREATE' };
	if (role !== 'plan-review' && role !== 'branch-review') return;
	return sessionId ? { owner: 'reviewer', action: 'RESUME', sessionId } : { owner: 'reviewer', action: 'CREATE' };
}

export const isReview = (role: RoleBrief['role']) => role === 'plan-review' || role === 'branch-review';

// Only the delivery payload is reduced. Receipts always bind to the full brief.
export function codingDelta(previous: RoleBrief, current: RoleBrief, briefHash: string, fullPath?: string) {
	const old = new Map(Object.entries(previous));
	const changed = Object.fromEntries(
		Object.entries(current).filter(
			([key, value]) =>
				!['handoff', 'contextSources', 'memory'].includes(key) &&
				JSON.stringify(value) !== JSON.stringify(old.get(key))
		)
	);
	const previouslyRequired = new Set(requiredSources(previous).map((s) => s.id));
	const promoted = new Set(
		requiredSources(current)
			.filter((s) => !previouslyRequired.has(s.id))
			.map((s) => s.id)
	);
	const sources = new Set(previous.contextSources.map((s) => JSON.stringify(s)));
	const handoff = new Set(previous.handoff.map((h) => JSON.stringify(h)));
	return {
		previousAttemptId: previous.attemptId,
		fullPath,
		briefHash,
		attemptId: current.attemptId,
		role: current.role,
		step: current.step,
		removed: Object.keys(previous).filter((k) => k !== 'memory' && !Object.hasOwn(current, k)),
		...changed,
		requirementRevisions: current.requirementRevisions ?? [],
		changedSources: current.contextSources.filter((s) => promoted.has(s.id) || !sources.has(JSON.stringify(s))),
		removedSourceIds: previous.contextSources
			.filter((s) => !current.contextSources.some((c) => c.id === s.id))
			.map((s) => s.id),
		updatedHandoffs: current.handoff.filter((h) => !handoff.has(JSON.stringify(h))),
		removedHandoffIds: previous.handoff
			.filter((h) => !current.handoff.some((c) => c.sourceId === h.sourceId))
			.map((h) => h.sourceId),
	};
}
