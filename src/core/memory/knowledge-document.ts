import { randomUUID } from 'node:crypto';
import { linkSync, lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { documentPath, type KnowledgeMeta } from '../../contracts/knowledge.js';
import { digest } from './identity.js';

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

function excerpt(body: string, count: number, hash: string) {
	const lines = body.split(/\r?\n/);
	let found: string | undefined;
	for (let n = 0; n + count <= lines.length; n++) {
		const candidate = lines.slice(n, n + count).join('\n');
		if (digest(candidate) !== hash) continue;
		if (found !== undefined) return;
		found = candidate;
	}
	return found;
}

export function prepareRewrite(
	root: string,
	target: string,
	revision: string,
	request?: { base: string; content: string; lines: string } | { meta: KnowledgeMeta; rule: string }
) {
	const { body, file, exists, mode } = readDocument(root, target);
	const base = digest(JSON.stringify([root, target, revision, exists, body]));
	if (!request) return { kind: 'source' as const, body, base, exists };
	const change = 'meta' in request ? directChange(body, base, request.meta, request.rule) : request;
	if (base !== change.base) throw Error('Document changed. Read the full current document again.');
	const next = change.content;
	if (!next.trim() || next.includes('\0') || Buffer.byteLength(next) > 1024 * 1024) throw Error('Invalid document.');
	const frontmatter = (value: string) => value.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/)?.[0];
	const header = frontmatter(body);
	if (exists && header !== frontmatter(next)) throw Error('Preserve document frontmatter.');
	const match = /^([1-9]\d*):([1-9]\d*)$/.exec(change.lines);
	if (!match) throw Error('Expected --lines START:END');
	const start = Number(match[1]),
		end = Number(match[2]),
		count = end - start + 1;
	const lines = next.split(/\r?\n/);
	if (start <= (frontmatter(next)?.split('\n').length ?? 0) || end > lines.length || count < 1 || count > 20)
		throw Error('Invalid rule range.');
	const rule = lines.slice(start - 1, end).join('\n');
	if (!rule.trim() || !excerpt(next, count, digest(rule))) throw Error('Select a safe, unique rule excerpt.');
	return {
		kind: 'rewrite' as const,
		rule,
		hash: digest(rule),
		count,
		apply() {
			if (next === body) return;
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
		const body = readDocument(root, meta.target).body;
		if (meta.excerptLines) return excerpt(body, meta.excerptLines, meta.published);
		const lines = body.split(/\r?\n/);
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

function directChange(body: string, base: string, meta: KnowledgeMeta, rule: string) {
	const { target, anchor, strategy, documentHash } = meta;
	if (
		!target ||
		!anchor?.trim() ||
		!documentHash ||
		meta.published ||
		(strategy !== 'replace' && strategy !== 'append')
	)
		throw Error('Missing direct edit');
	if (digest(body) !== documentHash) throw Error('Stale document');
	const lines = body.split(/\r?\n/);
	if (body.includes('\r') && body.replaceAll('\r\n', '').match(/[\r\n]/)) throw Error('Mixed line endings');
	const index = lines.indexOf(anchor);
	if (index < 0 || index !== lines.lastIndexOf(anchor) || lines.includes(rule)) throw Error('Ambiguous edit');
	const at = index + (strategy === 'append' ? 1 : 0);
	lines.splice(at, strategy === 'replace' ? 1 : 0, rule);
	const content = lines.join(body.includes('\r\n') ? '\r\n' : '\n');
	return { base, content, lines: at + 1 + ':' + (at + 1) };
}
