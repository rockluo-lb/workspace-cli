import fs from 'fs-extra';
import { createPublicKey, verify } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simpleGit } from 'simple-git';
import type { StartTaskOptions, StrictWorkflow } from '../shared/types.js';
import { hash, retainBytes, writeOnce } from './artifacts.js';

export async function packagedText(name: string) {
	const here = path.dirname(fileURLToPath(import.meta.url));
	for (const ancestor of ['../../..', '../../../..']) {
		const file = path.resolve(here, ancestor, name);
		if (await fs.pathExists(file)) return fs.readFile(file, 'utf8');
	}
	throw new Error(`${name} is missing from this installation`);
}

export async function sharedSource(history: string, reference: string, content: string) {
	const contentHash = hash(content);
	const snapshotPath = path.join(history, 'sources', `${contentHash}.txt`);
	await retainBytes(Buffer.from(content), snapshotPath);
	return { reference, snapshotPath, contentHash };
}

export async function configureStrict(
	taskDir: string,
	runId: string,
	options?: StartTaskOptions
): Promise<StrictWorkflow | undefined> {
	if (!options?.strict) {
		if (options?.hostEnforced || options?.hostPublicKey || options?.skillFiles?.length)
			throw new Error('Host enforcement, public key and skill settings require --strict');
		return;
	}
	if (!options.issueFile || !options.leadSessionId?.trim() || !options.hostEnforced || !options.hostPublicKey)
		throw new Error('Strict start requires --issue, --lead-session, --host-enforced and --host-public-key');
	const key = createPublicKey(await fs.readFile(options.hostPublicKey));
	if (key.asymmetricKeyType !== 'ed25519') throw new Error('The strict host public key must be Ed25519');
	const sources = await Promise.all([
		...['roles.contract.md', 'skill.md'].map(async (name) => [name, await packagedText(name)] as const),
		...[...new Set(options.skillFiles)].map(async (reference) => {
			if (!path.isAbsolute(reference)) throw new Error('Strict skill files must use absolute paths');
			return [reference, await fs.readFile(reference, 'utf8')] as const;
		}),
	]);
	const history = path.join(taskDir, 'history', runId);
	const skills = await Promise.all(sources.map(([reference, content]) => sharedSource(history, reference, content)));
	return { hostPublicKey: key.export({ type: 'spki', format: 'pem' }).toString(), skills };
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
