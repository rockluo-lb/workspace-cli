import { isDeepStrictEqual } from 'node:util';
import type { RoleBrief } from '../contracts/brief-schema.js';
import { roleResultSchema } from '../contracts/role-result-schema.js';
import { evidenceKind } from '../contracts/task-spec.js';
import { AppError } from '../shared/errors.js';
import { validateBranchReviewEvidence } from './acceptance.js';
import { resultTemplate } from './brief.js';

export function workerForm(brief: RoleBrief) {
	const branch = brief.role === 'branch-review';
	const review = branch || brief.role === 'plan-review';
	return {
		template: resultTemplate(brief),
		...(brief.role === 'verify' && {
			learning:
				'Only for a fresh, evidenced pass with a reusable project-specific method, optionally add reusableMethod to that acceptance row: title, scenario, rule, comparison, boundary (when it does not apply) and verification (observable check) in Chinese. Omit sensitive data, private paths and commands.',
			retry: 'Only for explicit verify reuseCandidates or reused CLI checks, after confirming unchanged conditions, move previously passed IDs out of acceptance into reuseAcceptanceIds. Recheck all other criteria.',
		}),
		instructions:
			'Return only the filled template with a nonempty Chinese summary. Use pass, fail or blocked. Never invent evidence. Omit CLI-owned metadata.',
		...(brief.role !== 'coding' && {
			status: [review ? 'covered' : 'passed', 'failed', 'blocked', 'not-covered'],
			evidence: { reference: '', observation: '', kind: evidenceKind.options },
			acceptanceRule:
				'Supply concrete evidence for positive outcomes and reason for every other status. Choose one allowed kind per evidence item.',
		}),
		...(review && {
			finding: {
				id: '',
				problem: '',
				suggestedChange: '',
				...(branch && {
					file: '',
					step: 'positive integer',
					trigger: '',
					impact: '',
					evidence: [{ reference: '', observation: '' }],
				}),
			},
			reviewRule: 'Carry or resolve only actual previous open finding IDs. Give new findings unique IDs.',
		}),
		...(branch && {
			passRule:
				'Pass requires checked evidence and unreviewed: []. List gaps in the assigned diff or necessary callers under unreviewed and return blocked if evidence is unavailable. Keep out-of-scope risks in the summary.',
		}),
	};
}

export function normalizeWorkerFields(payload: Record<string, unknown>) {
	if (payload.verdict === 'passed') payload.verdict = 'pass';
	if (payload.verdict === 'failed') payload.verdict = 'fail';
	if (Array.isArray(payload.acceptance))
		for (const row of payload.acceptance) {
			if (row && typeof row === 'object' && 'outcome' in row && !('status' in row)) {
				row.status = row.outcome;
				delete row.outcome;
			}
		}
}

export function compactResult(payload: Record<string, unknown>, metadata: Record<string, unknown>, traced: boolean) {
	const issues: string[] = [];
	for (const key of Object.keys(metadata)) {
		if (Object.hasOwn(payload, key) && !isDeepStrictEqual(payload[key], metadata[key]))
			issues.push(key + ': conflicts with CLI-owned value. Remove this field.');
	}
	const result = {
		openQuestions: [],
		...(metadata.role === 'verify' && { missingCommands: [] }),
		...payload,
		...metadata,
	};
	const parsed = roleResultSchema.safeParse(result);
	if (!parsed.success)
		for (const issue of parsed.error.issues) issues.push(issue.path.join('.') + ': ' + issue.message);
	if (traced && metadata.role === 'branch-review') {
		if (Array.isArray(payload.findings))
			payload.findings.forEach((f, i) => {
				if (!f || typeof f !== 'object') return;
				for (const key of ['id', 'trigger', 'impact', 'evidence'])
					if (!f[key]?.length) issues.push('findings.' + i + '.' + key + ': required');
			});
		if (parsed.success && parsed.data.role === 'branch-review' && parsed.data.verdict === 'pass')
			validateBranchReviewEvidence(parsed.data);
	}
	if (issues.length) throw new AppError('INVALID_RESULT', issues.join('\n'));
	return result;
}
