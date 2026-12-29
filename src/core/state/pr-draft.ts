import fs from 'fs-extra';
import { hash, retainBytes } from '../portable/artifacts.js';
import { AppError } from '../shared/errors.js';
import { writeTextAtomic } from '../shared/fs-utils.js';

export function markDraft(body: string, version: string) {
	const content = body + '\n<!-- vibe-pr ' + version;
	return content + ' ' + hash(content) + ' -->\n';
}

export async function draftState(file: string, expected: string) {
	const stat = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (!stat) return 'missing';
	if (!stat.isFile() || stat.nlink !== 1) return 'modified';
	const content = await fs.readFile(file, 'utf8');
	if (content === expected) return 'current';
	const marker = /\n<!-- vibe-pr ([a-f0-9]{64}) [a-f0-9]{64} -->\n$/.exec(content);
	return marker && markDraft(content.slice(0, marker.index), marker[1]!) === content ? 'stale' : 'modified';
}

export const draftWarning = '请先核对并移走手工修改的 PR 草稿或异常文件，再重新生成。';

export async function saveDraft(file: string, content: string) {
	const state = await draftState(file, content);
	if (state === 'modified') throw new AppError('STATE_CORRUPTED', draftWarning);
	if (state === 'missing') await retainBytes(Buffer.from(content), file, 'reject');
	if (state === 'stale') await writeTextAtomic(file, content);
}
