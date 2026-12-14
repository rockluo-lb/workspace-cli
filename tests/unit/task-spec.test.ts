import { expect, it } from 'vitest';
import { renderSpec, resolveSpec } from '../../src/core/contracts/task-spec.js';
import { parsePlanDraft } from '../../src/core/planning/planner.js';

it('keeps legacy plans readable and validates scope fields', () => {
	const steps = [{ title: 'Edit' }];
	expect(parsePlanDraft({ steps }).spec).toBeUndefined();
	expect(() => parsePlanDraft({ steps, spec: { objective: 'Edit', outOfScope: [' '] } })).toThrow();
	expect(resolveSpec({ objective: ' Edit ' }).objective).toBe('Edit');
});

it('rejects blocking questions before review and keeps advisory questions visible', () => {
	const question = 'Keep old values?';
	expect(() => resolveSpec({ objective: 'Edit', openQuestions: [{ question, severity: 'blocking' }] })).toThrow(
		question
	);
	const spec = resolveSpec({
		objective: 'Edit',
		outOfScope: ['Create'],
		openQuestions: [{ question, severity: 'advisory' }],
	});
	expect(renderSpec(spec)).toContain(question);
	expect(renderSpec(spec)).toContain('Excluded: Create');
});
