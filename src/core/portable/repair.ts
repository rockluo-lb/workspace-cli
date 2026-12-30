import { simpleGit } from 'simple-git';
import { devOwner } from '../../contracts/dev.js';
import type { RoleResult } from '../contracts/role-result-schema.js';
import { coversScopedFile } from '../execution/scope-files.js';
import type { ExecutionPlan, LocalFix, PlanStep, ProgressState } from '../shared/types.js';
import { planVersion, type Snapshot } from './artifacts.js';

export function coversFile(step: PlanStep, file: string) {
	return coversScopedFile(step.expectedFiles, file);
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

function localRepairTail(progress: ProgressState, priorHead: string, planHash: string) {
	const count = progress.commits.length;
	const fixes = (progress.fixes ?? []).filter((f) => f.afterSteps === count);
	const base = [progress.commits.at(-1)?.sha, ...fixes.map((f) => f.sha)].indexOf(priorHead);
	if (base < 0) return [];
	const tail = fixes.slice(base);
	return tail.every(
		(f) => f.sha && f.planHash === planHash && f.checks?.length && f.checks.every((c) => c.code === 0)
	)
		? tail
		: [];
}

// One changed file can affect several steps, including through overlapping scopes.
export function unaffectedCriteria(plan: ExecutionPlan, repairs: (PlanStep | LocalFix)[], files: string[]) {
	if (!files.length || files.some((file) => !repairs.some((step) => step.expectedFiles.includes(file)))) return [];
	const touched = new Set<PlanStep | LocalFix>(repairs);
	for (const file of files) {
		const owners = plan.steps.filter((step) => coversFile(step, file));
		if (!owners.length) return [];
		for (const step of owners) touched.add(step);
	}
	const affected = new Set([...touched].flatMap((step) => step.acceptanceIds ?? []));
	// Propagate impact through criteria shared across multiple steps.
	for (const id of affected) {
		for (const step of plan.steps) {
			if (!step.acceptanceIds?.includes(id)) continue;
			touched.add(step);
			for (const related of step.acceptanceIds) affected.add(related);
		}
	}
	if (
		[...touched].some(
			(step) => (typeof step.id === 'number' && !step.acceptanceIds?.length) || devOwner(step).startsWith('infra')
		)
	)
		return [];
	return (plan.acceptanceCriteria ?? [])
		.map((c) => c.id)
		.filter((id) => !affected.has(id) && plan.steps.some((step) => step.acceptanceIds?.includes(id)));
}

type Repair = PlanStep | LocalFix;

function recordedRepairs(plan: ExecutionPlan, progress: ProgressState, prior: Snapshot, commands: string[]) {
	const count = progress.commits.findIndex((c) => c.sha === prior.headSha) + 1;
	if (!coveredRepairs(plan, count, prior.planHash, commands)) return [];
	const steps = plan.steps.slice(count);
	const commits = progress.commits.slice(count);
	if (steps.length !== commits.length || steps.some((step, i) => step.id !== commits[i]?.step)) return [];
	return steps.map((step, i) => ({ ...step, sha: commits[i]!.sha }));
}

// Validate each parent and its own scope. A final diff can hide intermediate edits or a manual commit.
async function changedFiles(root: string, prior: string, repairs: (Repair & { sha?: string })[]) {
	const git = simpleGit(root);
	const files = new Set<string>();
	let parent = prior;
	for (const repair of repairs) {
		const { sha } = repair;
		if (!sha || (await git.raw(['rev-list', '--parents', '-1', sha])).trim() !== sha + ' ' + parent) return [];
		const changed = (await git.raw(['diff', '--name-only', '--no-renames', '-z', parent, sha]))
			.split('\0')
			.filter(Boolean);
		if (!changed.length || changed.some((file) => !repair.expectedFiles.includes(file))) return [];
		for (const file of changed) files.add(file);
		parent = sha;
	}
	return [...files];
}

export async function repairRange(
	root: string,
	{ plan, progress, current }: { plan: ExecutionPlan; progress: ProgressState; current: Snapshot },
	prior: Snapshot,
	commands: string[]
) {
	if (
		!prior.clean ||
		!current.clean ||
		prior.contextHash !== current.contextHash ||
		current.headSha === prior.headSha
	)
		return;
	const local = current.planHash === prior.planHash;
	const repairs = local
		? localRepairTail(progress, prior.headSha, current.planHash)
		: recordedRepairs(plan, progress, prior, commands);
	if (repairs.at(-1)?.sha !== current.headSha) return;
	const files = await changedFiles(root, prior.headSha, repairs);
	if (files.length) return { local, repairs, files };
}

export function canNarrowReview(
	result: Extract<RoleResult, { role: 'branch-review' }>,
	range: NonNullable<Awaited<ReturnType<typeof repairRange>>>
) {
	if (result.verdict === 'pass') return true;
	if (range.local || result.verdict !== 'fail' || !result.findings.length || !result.acceptance?.length) return false;
	const linked = new Set(
		range.repairs.flatMap((step) =>
			step.reviewSource?.attemptId === result.attemptId ? step.reviewSource.findingIds : []
		)
	);
	return (
		result.findings.every((f) => f.id && linked.has(f.id)) &&
		result.acceptance.every((a) => a.status !== 'blocked' && a.status !== 'not-covered')
	);
}

export function reusableOutcomes(
	prior: Extract<RoleResult, { role: 'verify' }>,
	eligible: string[],
	files: string[],
	sensitive: boolean
) {
	return prior.acceptance?.filter(
		(a) =>
			a.status === 'passed' &&
			a.evidence?.length &&
			eligible.includes(a.id) &&
			(!sensitive || a.evidence.every((e) => e.kind && ['api', 'unit'].includes(e.kind))) &&
			!a.evidence.some((e) => files.some((file) => e.reference.includes(file)))
	);
}
