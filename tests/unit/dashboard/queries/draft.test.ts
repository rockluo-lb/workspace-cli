import fs from 'fs-extra';
import path from 'node:path';
import { expect, it } from 'vitest';
import { defaultConfig } from '../../../../src/core/shared/config.js';
import { buildDraft, MarkdownPrBuilder } from '../../../../src/core/templates/pr-builder.js';
import { acceptedTask } from '../helpers/acceptance.js';

it('ties draft identity to the verified commit and commands without disclosing them', async () => {
	const { task, portable } = await acceptedTask();
	const result = task.receipts.verification!;
	if (result.role !== 'verify') throw Error('missing verification');
	const verified = { ...result, commands: [{ command: 'private-check', code: 0 }] };
	const plan = task.plan!;
	const content = await buildDraft(
		{ prBuilder: new MarkdownPrBuilder(), config: defaultConfig },
		{ issue: task.issue!, plan, progress: task.p },
		verified
	);
	expect(content).not.toContain('private-check');
	const file = path.join(task.dir, 'reports/pr.md');
	await fs.outputFile(file, content);
	const action = async (changes: Partial<typeof verified>) =>
		(await portable.draftAction(task.p, plan, { ...verified, ...changes })).actionKind;
	expect(await action({})).toBe('delivery');
	expect(await action({ commands: [{ command: 'other-check', code: 0 }] })).toBe('pr');
	expect(await action({ headSha: 'different' })).toBe('pr');
	expect(await action({ attemptId: 'another' })).toBe('pr');
	await fs.writeFile(file, content.replace('# ', '# 人工修订'));
	expect(await action({})).toBe('recover');
	await fs.appendFile(file, '人工备注');
	expect(await action({})).toBe('recover');
});
