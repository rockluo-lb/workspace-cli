import type { Signal } from '../routing/profile.js';
import type { PRBuildInput } from '../shared/types.js';

const suggestions: Record<Signal, string> = {
	permissionChange: 'Check authorization at the write boundary and try a denied role.',
	dataMutation: 'Check retries, duplicate submission and recovery after a failed write.',
	sharedComponent: 'Inspect callers outside this task for changes in defaults and events.',
	apiContractChange: 'Check request and response compatibility with existing clients.',
	crossRepository: 'Confirm rollout order and compatibility across repositories.',
	uiChange: 'Compare loading, empty and error states with the intended interaction.',
};

const chinese: Record<Signal, string> = {
	permissionChange: '检查写入时的权限校验，并用无权限的角色验证。',
	dataMutation: '检查重试、重复提交和写入失败后的恢复流程。',
	sharedComponent: '检查其他调用方是否受默认值或事件变化影响。',
	apiContractChange: '确认请求和响应与现有客户端兼容。',
	crossRepository: '确认各仓库的发布顺序和兼容性。',
	uiChange: '核对加载中、空数据和错误状态的交互。',
};

/** Delivery guidance only. These items never change the workflow verdict. */
export function humanReviewItems(
	{ plan, progress, acceptance }: Pick<PRBuildInput, 'plan' | 'progress' | 'acceptance'>,
	locale: 'en' | 'zh-CN' = 'en'
) {
	const zh = locale === 'zh-CN';
	const items = new Set<string>();
	for (const signal of progress.classification?.signals ?? []) items.add((zh ? chinese : suggestions)[signal]);
	for (const impact of plan.sharedImpacts ?? [])
		items.add(
			zh
				? '检查 ' +
						impact.affectedCallers.join('、') +
						' 中的 ' +
						impact.interface +
						' 是否满足兼容要求：' +
						impact.compatibility
				: `Check ${impact.interface} in ${impact.affectedCallers.join(', ')} against ${impact.compatibility}`
		);
	for (const outcome of acceptance ?? []) {
		if (outcome.evidence?.length && outcome.evidence.every((e) => e.kind === 'static'))
			items.add(
				zh
					? outcome.id + ' 仅有静态证据，请在运行时验证。'
					: `Exercise ${outcome.id} at runtime. Recorded evidence is static only.`
			);
	}
	for (const risk of plan.risks) items.add((zh ? '复核计划风险：' : 'Revisit the plan risk: ') + risk);
	const files = [...new Set(plan.steps.flatMap((step) => step.expectedFiles))];
	if (files.length)
		items.add(
			(zh ? '检查计划范围内的边界情况：' : 'Inspect boundary cases in the planned scope: ') +
				`${files.slice(0, 5).join(', ')}${files.length > 5 ? ' …' : ''}`
		);
	if (!items.size) items.add((zh ? '对照计划检查最终改动：' : 'Compare the final diff with ') + plan.summary);
	return [...items];
}
