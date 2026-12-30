import { simpleGit } from 'simple-git';
import { AppError } from '../shared/errors.js';

export interface ResolvedBase {
	/** The ref the task branch is cut from, e.g. `origin/feat/X`, or a local branch name. */
	ref: string;
	sha: string;
	/** Branch name on the remote, used as the PR target; absent when the base only exists locally. */
	remoteBranch?: string;
	warnings: string[];
}

const IGNORED_TOKENS = new Set(['origin', 'feat', 'feature', 'fix', 'epic', 'release', 'hotfix', 'refs', 'heads']);
const MAX_CANDIDATES = 8;

function tokens(name: string): string[] {
	return name
		.split(/[/\-_.]+/)
		.map((token) => token.toLowerCase())
		.filter((token) => token.length >= 3 && !IGNORED_TOKENS.has(token));
}

function ticketNumber(name: string): number | null {
	const match = /-(\d+)(?!.*-\d)/.exec(name);
	return match ? Number(match[1]) : null;
}

/** Remote branches that look like the requested one: shared name parts first, then the nearest ticket number. */
export function rankCandidates(requested: string, branches: string[]): string[] {
	const wanted = tokens(requested);
	const number = ticketNumber(requested);
	return branches
		.map((branch) => {
			const own = new Set(tokens(branch));
			const shared = wanted.filter(
				(token) => own.has(token) || [...own].some((item) => item.startsWith(token))
			).length;
			const other = ticketNumber(branch);
			const distance = number !== null && other !== null ? Math.abs(number - other) : Number.POSITIVE_INFINITY;
			return { branch, shared, distance };
		})
		.filter((item) => item.shared > 0)
		.sort((a, b) => b.shared - a.shared || a.distance - b.distance || a.branch.localeCompare(b.branch))
		.slice(0, MAX_CANDIDATES)
		.map((item) => item.branch);
}

async function remoteBranches(root: string, remote: string): Promise<string[]> {
	const output = await simpleGit(root).raw(['ls-remote', '--heads', remote]);
	return output
		.split('\n')
		.map((line) =>
			line
				.split('\t')[1]
				?.replace(/^refs\/heads\//, '')
				.trim()
		)
		.filter((name): name is string => Boolean(name));
}

/**
 * Resolves the base a task branch is cut from. A remote base is fetched fresh, so a stale
 * remote-tracking ref for a branch deleted on the remote is never used.
 */
export async function resolveBaseRef(root: string, requested: string, remote = 'origin'): Promise<ResolvedBase> {
	const git = simpleGit(root);
	if (!requested.trim() || requested.startsWith('-') || requested.startsWith('origin/-'))
		throw new AppError('BASE_NOT_FOUND', 'Supply a branch name.');
	// A fully qualified local branch is explicit, including in offline worktrees with an origin.
	if (requested.startsWith('refs/heads/')) {
		const sha = await git.raw(['show-ref', '--verify', '--hash', '--', requested]).catch(() => undefined);
		if (!sha?.trim())
			throw new AppError('BASE_NOT_FOUND', `Base branch ${requested} does not exist in this repository.`);
		return { ref: requested, sha: sha.trim(), warnings: [] };
	}
	const wantsRemote = requested.startsWith(`${remote}/`);
	const name = wantsRemote ? requested.slice(remote.length + 1) : requested;
	const hasRemote = (await git.getRemotes()).some((item) => item.name === remote);

	if (hasRemote) {
		const onRemote = (await remoteBranches(root, remote)).includes(name);
		if (onRemote) {
			await git.fetch(remote, name);
			const ref = `${remote}/${name}`;
			return { ref, sha: (await git.revparse([ref])).trim(), remoteBranch: name, warnings: [] };
		}
		const localExists = !wantsRemote && (await git.branchLocal()).all.includes(name);
		if (localExists) {
			return {
				ref: name,
				sha: (await git.revparse([name])).trim(),
				warnings: [
					`Base ${name} exists only locally, not on ${remote}; a PR from this task has no remote target until it is pushed.`,
				],
			};
		}
		const candidates = rankCandidates(name, await remoteBranches(root, remote));
		throw new AppError(
			'BASE_NOT_FOUND',
			[
				`Base branch ${name} is not on ${remote}${wantsRemote ? '' : ' or local'}.`,
				candidates.length > 0
					? `Similar branches on ${remote}:\n${candidates.map((branch) => `- ${branch}`).join('\n')}`
					: `No similar branch found on ${remote}.`,
				'Ask the user which base to use, then rerun with --base <branch>.',
			].join('\n')
		);
	}

	try {
		if (wantsRemote || !(await git.branchLocal()).all.includes(name)) throw Error('Unknown local branch');
		return { ref: name, sha: (await git.revparse([name])).trim(), warnings: [] };
	} catch {
		throw new AppError('BASE_NOT_FOUND', `Base branch ${name} does not exist in this repository.`);
	}
}
