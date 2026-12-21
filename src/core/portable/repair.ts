import path from 'node:path';
import { devOwner } from '../contracts/dev.js';
import type { ExecutionPlan, PlanStep } from '../shared/types.js';
import { planVersion } from './artifacts.js';

export function coversFile(step: PlanStep, file: string) {
	if (
		path.isAbsolute(file) ||
		file.split('/').some((part) => ['', '.', '..', '.git'].includes(part)) ||
		/[*?[\]{}]/.test(file)
	)
		return false;
	return step.expectedFiles.some((pattern) => pattern === file || path.posix.matchesGlob(file, pattern));
}

// Only an append-only tail of bounded repairs can inherit the reviewed prefix.
export function coveredRepairs(plan: ExecutionPlan, count: number, approvedHash: string, commands: string[]) {
	const reviewed = plan.steps.slice(0, count);
	if (
		!count ||
		count >= plan.steps.length ||
		reviewed.some((s) => s.status !== 'committed') ||
		planVersion({ ...plan, steps: reviewed }) !== approvedHash
	)
		return false;
	return plan.steps.slice(count).every((step) => {
		const ids = step.acceptanceIds;
		if (
			step.origin !== 'fix' ||
			!/^(fix|style)\(/.test(step.commitMessage) ||
			!ids?.length ||
			!step.expectedFiles.length ||
			!commands.length ||
			JSON.stringify(step.verifyCommands) !== JSON.stringify(commands)
		)
			return false;
		const linked = reviewed.filter(
			(s) => devOwner(s) === devOwner(step) && step.expectedFiles.some((file) => coversFile(s, file))
		);
		if (
			plan.sharedImpacts?.some(
				(impact) =>
					impact.acceptanceIds.some((id) => ids.includes(id)) ||
					linked.some((s) => impact.stepIds.includes(s.id))
			)
		)
			return false;
		return (
			ids.every((id) => linked.some((s) => s.acceptanceIds?.includes(id))) &&
			step.expectedFiles.every((file) =>
				linked.some((s) => coversFile(s, file) && s.acceptanceIds?.some((id) => ids.includes(id)))
			)
		);
	});
}

// One changed file can affect several steps, including through overlapping scopes.
export function unaffectedCriteria(plan: ExecutionPlan, count: number, files: string[]) {
	const repairs = plan.steps.slice(count);
	if (!files.length || files.some((file) => !repairs.some((step) => step.expectedFiles.includes(file)))) return [];
	const touched = new Set(repairs);
	for (const step of plan.steps) if (files.some((file) => coversFile(step, file))) touched.add(step);
	const affected = new Set([...touched].flatMap((step) => step.acceptanceIds ?? []));
	// Propagate impact through criteria shared across multiple steps.
	for (const id of affected) {
		for (const step of plan.steps) {
			if (!step.acceptanceIds?.includes(id)) continue;
			touched.add(step);
			for (const related of step.acceptanceIds) affected.add(related);
		}
	}
	if ([...touched].some((step) => !step.acceptanceIds?.length || devOwner(step).startsWith('infra'))) return [];
	return (plan.acceptanceCriteria ?? [])
		.map((c) => c.id)
		.filter((id) => !affected.has(id) && plan.steps.some((step) => step.acceptanceIds?.includes(id)));
}
