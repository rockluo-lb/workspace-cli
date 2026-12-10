import fs from 'fs-extra';
import path from 'node:path';
import { AppError } from '../shared/errors.js';
import { writeJsonAtomic } from '../shared/fs-utils.js';
import { resolveStateBaseDir } from '../shared/state-paths.js';
import type { EstimateRecord, PlanDecision } from '../shared/types.js';

/** One repository taking part in a ticket. `stateDir` is that repository's vibe workspace state. */
export interface GroupMember {
	repository: string;
	root: string;
	stateDir: string;
	branch: string;
	baseRef?: string;
	joinedAt: string;
}

export interface GroupDecision extends PlanDecision {
	/** Repository whose plan first recorded the decision. */
	from: string;
	at: string;
}

/**
 * One Jira ticket worked on in several repositories: shared user decisions and the ticket's
 * single effort estimate live here, so other repositories neither re-ask nor re-estimate.
 */
export interface TaskGroup {
	version: 1;
	id: string;
	jiraKey: string;
	members: GroupMember[];
	decisions: GroupDecision[];
	estimates: EstimateRecord[];
	createdAt: string;
	updatedAt: string;
}

const GROUP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function assertGroupId(id: string): void {
	if (!GROUP_ID.test(id)) {
		throw new AppError(
			'GROUP_CONFLICT',
			`Group ID must be 1–64 letters, digits, dots, dashes or underscores: ${id}`
		);
	}
}

function key(question: string): string {
	return question.trim().replace(/\s+/g, ' ');
}

/** Adds decisions recorded in one repository; a question already answered differently is a conflict. */
export function mergeDecisions(group: TaskGroup, decisions: PlanDecision[], from: string) {
	const known = new Map(group.decisions.map((decision) => [key(decision.question), decision]));
	const conflicts: string[] = [];
	let added = 0;
	for (const decision of decisions) {
		const existing = known.get(key(decision.question));
		if (!existing) {
			const entry: GroupDecision = { ...decision, from, at: new Date().toISOString() };
			group.decisions.push(entry);
			known.set(key(decision.question), entry);
			added += 1;
		} else if (existing.answer.trim() !== decision.answer.trim()) {
			conflicts.push(
				`"${decision.question}": ${from} answered "${decision.answer}", the group already has "${existing.answer}" from ${existing.from}`
			);
		}
	}
	return { added, conflicts };
}

/** Plan decisions with the group's decisions added; questions the plan already answers stay as they are. */
export function decisionsForPlan(group: TaskGroup, current: PlanDecision[]) {
	const answered = new Set(current.map((decision) => key(decision.question)));
	const pulled = group.decisions
		.filter((decision) => !answered.has(key(decision.question)))
		.map(({ question, answer, source }) => ({ question, answer, ...(source && { source }) }));
	return { decisions: [...current, ...pulled], pulled: pulled.length };
}

export class TaskGroupStore {
	constructor(private readonly baseDir: () => string = resolveStateBaseDir) {}

	private file(id: string): string {
		assertGroupId(id);
		return path.join(this.baseDir(), 'groups', id, 'group.json');
	}

	dir(id: string): string {
		return path.dirname(this.file(id));
	}

	async load(id: string): Promise<TaskGroup | null> {
		const file = this.file(id);
		return (await fs.pathExists(file)) ? ((await fs.readJson(file)) as TaskGroup) : null;
	}

	async require(id: string): Promise<TaskGroup> {
		const group = await this.load(id);
		if (!group) throw new AppError('GROUP_CONFLICT', `Group ${id} does not exist.`);
		return group;
	}

	async save(group: TaskGroup): Promise<void> {
		group.updatedAt = new Date().toISOString();
		await fs.ensureDir(this.dir(group.id));
		await writeJsonAtomic(this.file(group.id), group);
	}

	/** Creates the group on first use and adds or refreshes this repository as a member. */
	async join(id: string, jiraKey: string, member: Omit<GroupMember, 'joinedAt'>) {
		const now = new Date().toISOString();
		const group: TaskGroup = (await this.load(id)) ?? {
			version: 1,
			id,
			jiraKey,
			members: [],
			decisions: [],
			estimates: [],
			createdAt: now,
			updatedAt: now,
		};
		if (group.jiraKey !== jiraKey) {
			throw new AppError(
				'GROUP_CONFLICT',
				`Group ${id} belongs to ${group.jiraKey}, not ${jiraKey}. A group covers one ticket across repositories.`
			);
		}
		const created = group.members.length === 0;
		const previous = group.members.find((item) => path.resolve(item.root) === path.resolve(member.root));
		group.members = [
			...group.members.filter((item) => item !== previous),
			{ ...member, joinedAt: previous?.joinedAt ?? now },
		];
		await this.save(group);
		return { group, created };
	}
}
