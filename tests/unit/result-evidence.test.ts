import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, it } from 'vitest';
import { assertCurrentChecks, assertFindings, readChecks } from '../../src/core/portable/result-evidence.js';
import { createTempDir } from '../helpers/test-env.js';

const snapshot = { headSha: 'head', planHash: 'plan', worktreeHash: 'tree', clean: false };
const lint = { command: 'lint', code: 0 };
const build = { command: 'build', code: 0 };
const saved = { snapshot, results: [lint, build].map((r) => ({ ...r, stdout: 'retained', stderr: '' })) };

it('reads only the check record pointed to by this attempt', async ({ onTestFinished }) => {
	const dir = await createTempDir('checks-');
	onTestFinished(() => fs.remove(dir));
	expect(await readChecks(dir)).toBeUndefined();
	const pointer = path.join(dir, 'latest-check.json');
	const file = 'checks-' + randomUUID() + '.json';
	await fs.writeJson(path.join(dir, file), saved);
	await fs.writeJson(pointer, { file });
	expect(await readChecks(dir)).toEqual(saved);
	for (const invalid of ['../' + file, 42, 'unrelated.json']) {
		await fs.writeJson(pointer, { file: invalid });
		await expect(readChecks(dir)).rejects.toMatchObject({ code: 'CHECKS_OUTDATED' });
	}
});
it('matches the checked snapshot, command order and exit status without requiring logs from the worker', () => {
	assertCurrentChecks(snapshot, saved, [lint, build]);
	for (const patch of [{ worktreeHash: 'other' }, { headSha: 'other' }, { planHash: 'other' }])
		expect(() => assertCurrentChecks({ ...snapshot, ...patch }, saved, [lint, build])).toThrow(/current CLI/);
	for (const reported of [[lint], [build, lint], [lint, { ...build, code: 1 }], [lint, build, build]])
		expect(() => assertCurrentChecks(snapshot, saved, reported)).toThrow(/current CLI/);
	expect(() => assertCurrentChecks(snapshot, undefined, [lint, build])).toThrow(/current CLI/);
});
it('requires one disposition per prior finding, permitting new IDs', () => {
	const a = { id: 'a' },
		b = { id: 'b' },
		c = { id: 'c' };
	assertFindings([], [a, b]);
	assertFindings([a, b], [a, c], ['b']);
	assertFindings([a, b], [], ['b', 'a']);
	for (const [current, resolved] of [
		[[a], []],
		[[a, b], ['a']],
		[[a, b], ['c']],
		[[a, a, b], []],
		[[a], ['b', 'b']],
		[[a, b, {}], []],
	] satisfies [{ id?: string }[], string[]][])
		expect(() => assertFindings([a, b], current, resolved)).toThrow(/carry forward/);
});
