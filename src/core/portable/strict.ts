import fs from 'fs-extra';
import { createPublicKey, verify } from 'node:crypto';
import { simpleGit } from 'simple-git';
import type { StartTaskOptions, StrictWorkflow } from '../shared/types.js';
import { writeOnce } from './artifacts.js';

export async function configureStrict(options?: StartTaskOptions): Promise<StrictWorkflow | undefined> {
	if (!options?.strict) {
		if (
			options?.hostEnforced ||
			options?.hostPublicKey ||
			options?.skillFiles?.length ||
			options?.verifySkillFiles?.length
		)
			throw new Error('Host enforcement, public key and skill settings require --strict');
		return;
	}
	if (!options.issueFile || !options.leadSessionId?.trim() || !options.hostEnforced || !options.hostPublicKey)
		throw new Error('Strict start requires --issue, --lead-session, --host-enforced and --host-public-key');
	const key = createPublicKey(await fs.readFile(options.hostPublicKey));
	if (key.asymmetricKeyType !== 'ed25519') throw new Error('The strict host public key must be Ed25519');
	return { hostPublicKey: key.export({ type: 'spki', format: 'pem' }).toString(), acceptanceTraceVersion: 1 };
}

export function authenticateResult(settings: StrictWorkflow, bytes: Buffer, signature?: Buffer) {
	if (!signature || !verify(null, bytes, settings.hostPublicKey, signature))
		throw new Error('Strict result requires a valid Ed25519 signature from the registered host');
}

export interface CommitIntent {
	step: number;
	parent: string;
	tree: string;
	message: string;
}

export async function readCommitIntent(file: string): Promise<CommitIntent | undefined> {
	if (await fs.pathExists(file)) return fs.readJson(file);
}

export async function recordCommitIntent(
	file: string,
	root: string,
	step: number,
	message: string,
	expectedParent: string
) {
	const git = simpleGit(root);
	const parent = await git.revparse(['HEAD']);
	if (parent !== expectedParent) throw new Error('HEAD changed after the checked coding result');
	const tree = await git.raw(['write-tree']);
	const intent = { step, parent, tree: tree.trim(), message };
	await writeOnce(file, intent);
	return intent;
}

export async function completeCheckedCommit(
	root: string,
	branch: string,
	intent: CommitIntent,
	commit: () => Promise<unknown>
) {
	const git = simpleGit(root);
	if ((await git.branchLocal()).current !== branch) throw new Error(`Resume the checked commit on branch ${branch}`);
	let head = await git.revparse(['HEAD']);
	if (head === intent.parent) {
		if ((await git.raw(['write-tree'])).trim() !== intent.tree)
			throw new Error(
				'The staged tree no longer matches the checked commit intent; the host must restore the checked index'
			);
		await commit();
		head = await git.revparse(['HEAD']);
	}
	const parents = (await git.raw(['rev-list', '--parents', '-n', '1', 'HEAD'])).trim().split(' ');
	const tree = await git.revparse(['HEAD^{tree}']);
	const message = (await git.raw(['show', '-s', '--format=%B', 'HEAD'])).trimEnd();
	if (
		parents.length !== 2 ||
		parents[1] !== intent.parent ||
		tree !== intent.tree ||
		message !== intent.message.trimEnd()
	)
		throw new Error(
			'HEAD does not match the checked commit intent; the host must inspect and restore the intended commit state'
		);
	return head;
}
