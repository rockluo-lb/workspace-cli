import fs from 'fs-extra';
import path from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { writeOnce } from '../../src/core/portable/artifacts.js';
import { createTempDir } from '../helpers/test-env.js';

it.each(['receipt.json', 'intent.json', 'brief.json'])(
	'keeps interrupted %s writes invisible and retryable',
	async (name) => {
		const dir = await createTempDir('immutable-');
		onTestFinished(() => fs.remove(dir));
		const target = path.join(dir, name);
		const value = { message: '已验证' };
		const write = vi.spyOn(fs, 'writeFile').mockImplementationOnce(async (file) => {
			fs.writeFileSync(String(file), '{');
			throw Error('interrupted');
		});
		try {
			await expect(writeOnce(target, value)).rejects.toThrow('interrupted');
		} finally {
			write.mockRestore();
		}
		expect(await fs.pathExists(target)).toBe(false);
		expect(await fs.readdir(dir)).toEqual([]);
		await writeOnce(target, value, 0);
		for (const next of [value, {}])
			await expect(writeOnce(target, next, 0)).rejects.toMatchObject({ code: 'EEXIST' });
		expect(await fs.readFile(target, 'utf8')).toBe(JSON.stringify(value) + '\n');
	}
);
