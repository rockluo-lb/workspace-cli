import fs from 'fs-extra';
import path from 'node:path';
import { expect, it } from 'vitest';
import { acceptanceDetails } from '../../../../src/application/queries/dashboard/acceptance.js';
import { addScreenshotLinks } from '../../../../src/application/queries/dashboard/artifacts.js';
import { detailSchema } from '../../../../src/contracts/dashboard.js';
import { storeScreenshot } from '../../../../src/core/portable/screenshots.js';
import { acceptedTask } from '../helpers/acceptance.js';

it('adds retained screenshots only to matching criteria and preserves the original receipt', async () => {
	const { task } = await acceptedTask();
	const matrix = detailSchema.shape.matrix.parse(acceptanceDetails(task, false).matrix);
	const folder = path.join(task.dir, 'attempts/verify');
	const source = path.join(folder, 'input.png');
	const png = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
		'base64'
	);
	await fs.outputFile(source, png);
	const { reference, file } = await storeScreenshot(folder, task.key, source, 'saved', true);
	const name = 'attempts/verify/screenshot-links.json';
	await fs.writeJson(path.join(task.dir, name), [
		{ criteria: ['save'], reference, observation: '保存后显示成功提示' },
	]);
	task.files.set(name, 'revision');
	await addScreenshotLinks(task, matrix);
	expect(matrix[0]!.verification?.evidence).toEqual([
		{ kind: 'visual', reference, observation: '补充对照 · 保存后显示成功提示' },
	]);
	expect(matrix[1]!.verification?.evidence).toBeUndefined();
	expect(task.receipts.verification?.acceptance?.[0]?.evidence).toBeUndefined();
	await fs.unlink(file);
	await expect(addScreenshotLinks(task, matrix)).rejects.toThrow('screenshot reference');
});
