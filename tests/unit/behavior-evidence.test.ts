import { expect, it } from 'vitest';
import { roleResultSchema } from '../../src/core/contracts/role-result-schema.js';
import { prepareCommands } from '../../src/core/execution/test-scope.js';
import { validateAcceptanceResult } from '../../src/core/portable/acceptance.js';

const check = (kind?: string) => {
	const result = roleResultSchema.parse({
		contractVersion: '1.0.0',
		runId: 'run',
		attemptId: 'attempt',
		jiraKey: 'PJ-1',
		sessionId: 'worker',
		briefHash: 'hash',
		reportPath: 'report.md',
		openQuestions: [],
		role: 'verify',
		headSha: 'head',
		verdict: 'pass',
		commands: [{ command: 'lint', code: 0 }],
		missingCommands: [],
		acceptance: [
			{
				id: 'AC-1',
				status: 'passed',
				evidence: [{ kind, reference: 'trace', observation: 'Closed after save' }],
			},
		],
	});
	if (result.role !== 'verify') throw new Error();
	validateAcceptanceResult(result, [{ id: 'AC-1', text: 'Closes', verificationMethods: ['browser', 'integration'] }]);
};
it('requires a permitted evidence kind for behavior checks', () => {
	expect(() => check('static')).toThrow('AC-1');
	expect(() => check()).toThrow('AC-1');
	expect(() => check('browser')).not.toThrow();
	expect(() => check('integration')).not.toThrow();
});
it('preserves explicit tests and related-file commands on a source-only change', async () => {
	const target = 'pnpm test -- tests/unit/test-scope.test.ts';
	const commands = await prepareCommands(
		process.cwd(),
		[target, 'pnpm exec vitest related --run {files}'],
		['src/index.ts']
	);
	expect(commands).toEqual([target, "pnpm exec vitest related --run 'src/index.ts'"]);
});
