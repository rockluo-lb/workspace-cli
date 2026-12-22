import fs from 'fs-extra';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { LinkedDirectory, SkillDocument } from '../../../../src/contracts/user-skills.js';
import { dashboardServer } from '../helpers/server.js';

const route = '/memory/skills';
it('requires the latest skill revision for updates and deletion', async () => {
	const { get, write } = await dashboardServer();
	const name = 'checkout';
	const read = async () => (await get(route + '/' + name)).json<SkillDocument>();
	const create = { action: 'create', name, content: '# Checkout' };
	expect((await write(route, create)).statusCode).toBe(204);
	expect((await write(route, create)).statusCode).toBe(409);
	expect((await get(route)).json().names).toEqual([name]);
	const original = await read();
	expect(original.content).toBe(create.content);
	const update = { ...original, action: 'update', content: '# Updated' };
	expect((await write(route, update)).statusCode).toBe(204);
	expect((await write(route, update)).statusCode).toBe(409);
	const remove = { action: 'delete', name, revision: original.revision };
	expect((await write(route, remove)).statusCode).toBe(409);
	const latest = await read();
	expect(latest.content).toBe(update.content);
	expect((await write(route, { ...remove, revision: latest.revision })).statusCode).toBe(204);
	expect((await get(route)).json().names).toEqual([]);
});

it('keeps individual imports unlinked across refreshes until manual sync', async () => {
	const { get, write, local } = await dashboardServer();
	const source = path.join(local.root, 'skills');
	for (const name of ['checkout', 'orders']) await fs.outputFile(path.join(source, name, 'SKILL.md'), '# ' + name);
	const links = async () => (await get(route)).json<{ links: LinkedDirectory[] }>().links;
	expect((await write(route, { action: 'import', source })).statusCode).toBe(204);
	const group = (await links())[0]!;
	const { id } = group;
	const { key } = group.items.find((i) => i.name === 'checkout')!;
	const response = await get(route + '/links/' + id + '/' + key);
	expect(response.body).toBe('# checkout');
	expect(response.headers['content-type']).toContain('text/plain');
	expect((await write(route, { action: 'unlink', id, key })).statusCode).toBe(204);
	for (let refresh = 0; refresh < 2; refresh++)
		expect((await links())[0]!.items.map((i) => i.name)).toEqual(['orders']);
	expect((await write(route, { action: 'sync', id })).statusCode).toBe(204);
	expect((await links())[0]!.items).toEqual(group.items);
	expect((await write(route, { action: 'unlink', id })).statusCode).toBe(204);
	expect(await links()).toEqual([]);
	expect(await fs.readFile(path.join(source, 'checkout/SKILL.md'), 'utf8')).toBe('# checkout');
});
