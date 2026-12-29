import { expect, it } from 'vitest';
import { matchesCommands } from '../../src/core/portable/verification.js';

it('compares ordered brief commands and recorded results with the same requirements', () => {
	const expected = ['lint', 'test a'];
	for (const commands of [expected, ['test a', 'lint'], ['lint', 'test b'], ['lint'], [...expected, 'lint']]) {
		const matches = commands === expected;
		expect(matchesCommands(expected, [...commands])).toBe(matches);
		expect(
			matchesCommands(
				expected,
				commands.map((command) => ({ command }))
			)
		).toBe(matches);
	}
});
