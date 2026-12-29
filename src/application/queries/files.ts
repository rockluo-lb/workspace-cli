import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { hash } from '../../core/portable/artifacts.js';

export const types: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.md': 'text/markdown',
	'.txt': 'text/plain',
};
const limit = 8 * 1024 * 1024;

export async function directory(dir: string) {
	if ((await realpath(dir)) !== dir || !(await lstat(dir)).isDirectory()) throw Error('Invalid state directory');
}

export async function inventory(dir: string) {
	await directory(dir);
	const files = new Map<string, string>();
	async function visit(folder: string) {
		for (const entry of await readdir(folder, { withFileTypes: true })) {
			const file = path.join(folder, entry.name);
			const name = path.relative(dir, file).split(path.sep).join('/');
			if (entry.isDirectory()) {
				await visit(file);
				continue;
			}
			if (!entry.isFile()) {
				if (name !== 'plan.md' && types[path.extname(name)]) continue;
				throw Error('Invalid task file');
			}
			const stat = await lstat(file);
			if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) {
				if (name !== 'plan.md' && types[path.extname(name)]) continue;
				throw Error('Invalid state file');
			}
			files.set(name, [stat.ino, stat.mtimeMs, stat.size].join(':'));
		}
	}
	await visit(dir);
	const revision = hash(JSON.stringify([(await lstat(dir)).ino, ...[...files].sort()]));
	return { files, revision };
}

export function nonemptyModifiedAt(fingerprint: string) {
	const [, mtime, size] = fingerprint.split(':');
	return Number(size) > 0 ? Math.floor(Number(mtime)) : NaN;
}

export function redact(text: string) {
	return text
		.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, '[redacted]')
		.replace(
			/(bearer\s+|(?:token|password|secret|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)(?:bearer\s+)?[^\s"',&]+/gi,
			'$1[redacted]'
		)
		.replace(/(?:gh[pousr]_|github_pat_|sk-)[\w-]{16,}/g, '[redacted]');
}

export async function readArtifact(dir: string, name: string, identity: string) {
	const file = path.join(dir, name);
	if (!file.startsWith(dir + path.sep) || (await realpath(file)) !== file) throw Error('Invalid artifact');
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await handle.stat();
		if (
			!stat.isFile() ||
			stat.nlink !== 1 ||
			stat.size > limit ||
			identity !== [stat.ino, stat.mtimeMs, stat.size].join(':')
		)
			throw Error('Artifact changed');
		const bytes = await handle.readFile();
		if (bytes.length > limit) throw Error('Artifact too large');
		const type = types[path.extname(name).toLowerCase()];
		if (type?.startsWith('text/'))
			return { type: 'text/plain; charset=utf-8', bytes: Buffer.from(redact(bytes.toString())) };
		if (
			(type === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') ||
			(type === 'image/jpeg' && bytes.subarray(0, 3).toString('hex') === 'ffd8ff') ||
			(type === 'image/webp' &&
				bytes.toString('ascii', 0, 4) === 'RIFF' &&
				bytes.toString('ascii', 8, 12) === 'WEBP')
		)
			return { type, bytes };
		throw Error('Unsupported evidence');
	} finally {
		await handle.close();
	}
}
