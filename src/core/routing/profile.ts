import { z } from 'zod';
import type { JiraIssueContext } from '../shared/types.js';

export const profileSchema = z.enum(['quick', 'standard', 'complex']);
export const signalSchema = z.enum([
	'uiChange',
	'sharedComponent',
	'apiContractChange',
	'crossRepository',
	'dataMutation',
	'permissionChange',
]);
export type Profile = z.infer<typeof profileSchema>;
export type Signal = z.infer<typeof signalSchema>;
export const classificationSchema = z.strictObject({
	profile: profileSchema,
	signals: z.array(signalSchema),
	reason: z.string().min(1),
	guidance: z.string().min(1),
});
export type Classification = z.infer<typeof classificationSchema>;

const instructions: Record<Profile, string> = {
	quick: 'Prefer one focused step. Check the reported behavior and its nearest regression. Keep handoff brief.',
	standard: 'Split by deliverable. Map acceptance criteria to affected paths and check failure cases.',
	complex:
		'Map dependencies and affected callers before coding. Review shared boundaries, compatibility and rollback risks. Verify integration across affected paths.',
};

export function classify(issue: JiraIssueContext, override?: Profile, extra: Signal[] = []): Classification {
	const text = [issue.summary, issue.description, ...issue.labels, ...issue.acceptanceCriteria].join(' ');
	const signals = new Set(signalSchema.array().parse(extra));
	if (
		issue.links.some((link) => link.type === 'figma') ||
		/\b(ui|drawer|dialog|button|css|layout|frontend)\b|页面|样式|弹窗|按钮/i.test(text)
	)
		signals.add('uiChange');
	if (/shared[- ]component|公共组件|共享组件/i.test(text)) signals.add('sharedComponent');
	if (/api[- ]contract|接口契约|接口变更/i.test(text)) signals.add('apiContractChange');
	if (/cross[- ]repo|migration|跨仓库|迁移/i.test(text)) signals.add('crossRepository');
	if (/\b(delete|persist|save|mutation)\b|保存|删除|写入/i.test(text)) signals.add('dataMutation');
	if (/\b(permissions?|authorization|rbac)\b|权限|鉴权/i.test(text)) signals.add('permissionChange');
	const high = [...signals].some((s) => s !== 'uiChange' && s !== 'dataMutation');
	const small =
		/\b(typo|i18n|copywriting|spelling)\b|文案|错别字/i.test(issue.summary) &&
		issue.acceptanceCriteria.length <= 1 &&
		!signals.has('dataMutation');
	const profile = profileSchema.parse(override ?? (high ? 'complex' : small ? 'quick' : 'standard'));
	const reason = override
		? 'Explicit --profile'
		: high
			? 'Shared boundary or permissions'
			: small
				? 'Focused copy change'
				: 'Default delivery scope';
	return { profile, signals: [...signals], reason, guidance: instructions[profile] };
}

export function describeProfile(c?: Classification) {
	return c ? [c.profile, c.reason, ...c.signals, c.guidance].join(' · ') : '';
}
