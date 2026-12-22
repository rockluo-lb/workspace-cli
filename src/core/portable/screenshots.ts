import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { RoleResult } from '../contracts/role-result-schema.js';
import { AppError } from '../shared/errors.js';
import { hash, retainBytes } from './artifacts.js';

const limit = 8 * 1024 * 1024;
const invalid = (message: string) => new AppError('INVALID_RESULT', message);
function format(bytes: Buffer) {
	if (
		bytes.length >= 45 &&
		bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
		bytes.toString('ascii', 12, 16) === 'IHDR' &&
		bytes.subarray(-8).toString('hex') === '49454e44ae426082'
	)
		return 'png';
	if (
		bytes.length > 12 &&
		bytes.subarray(0, 3).toString('hex') === 'ffd8ff' &&
		bytes.readUInt16BE(bytes.length - 2) === 0xffd9
	)
		return 'jpg';
	if (
		bytes.length > 20 &&
		bytes.toString('ascii', 0, 4) === 'RIFF' &&
		bytes.readUInt32LE(4) + 8 === bytes.length &&
		bytes.toString('ascii', 8, 15) === 'WEBPVP8'
	)
		return 'webp';
	throw invalid('Expected a complete PNG, JPEG or WebP screenshot.');
}

async function readImage(file: string) {
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await handle.stat();
		if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit)
			throw invalid('Expected a regular screenshot file up to 8 MiB.');
		const bytes = await handle.readFile();
		if (bytes.length !== stat.size) throw invalid('Screenshot changed during import.');
		return { bytes, extension: format(bytes), digest: hash(bytes) };
	} finally {
		await handle.close();
	}
}

export async function storeScreenshot(dir: string, key: string, source: string, name: string, mock: boolean) {
	if (!/^[\p{L}\p{N}_-]{1,60}$/u.test(name))
		throw invalid('Use a short descriptive screenshot name without a path or extension.');
	const image = await readImage(source);
	const folder = path.join(await realpath(dir), 'screenshots');
	await mkdir(folder, { recursive: true, mode: 0o700 });
	if ((await realpath(folder)) !== folder) throw invalid('Invalid screenshot directory.');
	const filename = key + '-' + name + '-' + (mock ? 'mock' : 'live') + '-' + image.digest + '.' + image.extension;
	if (Buffer.byteLength(filename) > 255) throw invalid('Use a shorter screenshot name.');
	const file = path.join(folder, filename);
	const existing = await lstat(file).catch((error) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (existing && (!existing.isFile() || existing.nlink !== 1)) throw invalid('Invalid screenshot target.');
	await retainBytes(image.bytes, file);
	return { reference: 'screenshots/' + filename, file };
}

export async function checkScreenshots(dir: string, result: RoleResult) {
	if (result.role !== 'verify') return;
	const refs = new Set<string>();
	for (const item of result.acceptance ?? []) {
		const evidence = item.evidence ?? [];
		const shots = evidence.filter((e) => e.reference.startsWith('screenshots/'));
		if (item.status === 'passed' && evidence.some((e) => e.kind === 'visual') && !shots.length)
			throw invalid(
				item.id +
					' requires a retained screenshot. Run vibe screenshot ' +
					result.jiraKey +
					' --from FILE --name STATE and use the returned reference.'
			);
		for (const shot of shots) refs.add(shot.reference);
	}
	return checkScreenshotFiles(dir, result.jiraKey, refs);
}

export async function checkScreenshotFiles(dir: string, jiraKey: string, refs: Set<string>) {
	if (!refs.size) return;
	const root = await realpath(dir);
	for (const ref of refs) {
		const match = /^screenshots\/[\p{L}\p{N}_-]+-(?:mock|live)-([a-f0-9]{64})\.(png|jpg|webp)$/u.exec(ref);
		const file = path.join(root, ref);
		if (
			!match ||
			!ref.startsWith('screenshots/' + jiraKey + '-') ||
			(await realpath(file).catch(() => null)) !== file
		)
			throw invalid('Use a screenshot reference from this verification attempt.');
		const image = await readImage(file);
		if (image.digest !== match[1] || image.extension !== match[2])
			throw invalid('Screenshot changed after import. Capture the final state again.');
	}
}
