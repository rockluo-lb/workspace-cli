import { randomUUID } from 'node:crypto';
import { linkSync, lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { documentPath, type KnowledgeMeta } from '../../contracts/knowledge.js';
import { digest } from './identity.js';
import { normalized } from './terms.js';

export function readDocument(root: string, target: string) {
	const file = path.join(root, documentPath.parse(target));
	const dir = path.dirname(file);
	if (realpathSync(dir) !== dir || !lstatSync(dir).isDirectory()) throw Error('Invalid directory');
	const stat = lstatSync(file, { throwIfNoEntry: false });
	if (!stat) {
		if (!target.startsWith('docs/capabilities/')) throw Error('Missing project rule');
		return { file, body: '', mode: 0o644, exists: false };
	}
	if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024 || realpathSync(file) !== file)
		throw Error('Invalid document');
	const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
	if (body.includes('\0')) throw Error('Binary file');
	return { file, body, mode: stat.mode & 0o777, exists: true };
}

export function prepareDocument(root: string, target: string, meta: KnowledgeMeta, rule: string, revision: string) {
	const original = readDocument(root, target);
	const { body, file, exists, mode } = original;
	const nl = body.includes('\r\n') ? '\r\n' : '\n';
	const heading = '## ' + meta.title;
	const block = [heading, '', '适用场景：' + meta.scenario, '', '- ' + rule].join(nl);
	const same = body.split(/\r?\n/).filter((line) => line.trim() === heading).length;
	const applied = same === 1 && body.endsWith(block + nl);
	if (!applied && (same || normalized(body).includes(normalized(rule)))) throw Error('Conflicting section');
	const prefix = exists ? (body.endsWith(nl) ? nl : nl + nl) : '# ' + meta.title + nl + nl;
	const addition = applied ? '' : prefix + block + nl;
	const next = body + addition;
	if (Buffer.byteLength(next) > 1024 * 1024) throw Error('Document too large');
	const token = digest(JSON.stringify([root, target, revision, exists, body, rule]));
	const diff = applied
		? '已存在相同内容，仅关联来源。'
		: (exists ? '追加至文末' : '新建文件') +
			'\n' +
			addition
				.split(nl)
				.slice(0, -1)
				.map((line) => '+ ' + line)
				.join('\n');
	return {
		diff,
		token,
		hash: digest(block.replaceAll('\r\n', '\n')),
		apply() {
			if (applied) return;
			const temp = file + '.' + randomUUID() + '.tmp';
			writeFileSync(temp, next, { flag: 'wx', mode });
			try {
				const current = readDocument(root, target);
				if (current.body !== body || current.exists !== exists) throw Error('Document changed');
				if (exists) renameSync(temp, file);
				else linkSync(temp, file);
			} finally {
				if (lstatSync(temp, { throwIfNoEntry: false })) unlinkSync(temp);
			}
			if (readDocument(root, target).body !== next) throw Error('Write not verified');
		},
	};
}

export function publishedRule(root: string, meta: KnowledgeMeta) {
	if (!meta.published || !meta.target) return;
	try {
		const lines = readDocument(root, meta.target).body.split(/\r?\n/);
		const heading = '## ' + meta.title;
		const i = lines.indexOf(heading);
		if (i < 0 || lines.lastIndexOf(heading) !== i) return;
		const end = lines.findIndex((line, n) => n > i && /^#{1,2} /.test(line));
		const block = lines
			.slice(i, end === -1 ? undefined : end)
			.join('\n')
			.trimEnd();
		if (digest(block) === meta.published) return lines[i + 4]?.slice(2);
	} catch {
		return;
	}
}
