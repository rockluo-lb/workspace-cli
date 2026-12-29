import type { Summary } from '../../../src/contracts/dashboard';

export const statusLabels: Record<Summary['displayStatus'], string> = {
	'Planning': '规划中',
	'Awaiting Decision': '待决策',
	'Developing': '开发中',
	'Reviewing': '评审中',
	'Verifying': '验证中',
	'Blocked': '受阻',
	'Ready': '可交付',
	'Aborted': '已终止',
};

const labels = new Map(
	Object.entries({
		'assigned': '已派发',
		'running': '执行中',
		'waiting': '待收回执',
		'quiet': '暂无更新',
		'stopped': '已停止',
		'unknown': '未收到回执',
		'quick': '快速任务',
		'standard': '标准任务',
		'complex': '复杂任务',
		'pass': '通过',
		'fail': '未通过',
		'complete': '已完成',
		'handoff': '已交接',
		'static': '静态检查',
		'unit': '单元测试',
		'integration': '集成测试',
		'browser': '浏览器验证',
		'api': '接口验证',
		'network': '网络检查',
		'visual': '视觉验收',
		'manual': '人工验证',
		'decision': '决策',
		'review': '评审',
		'finding': '问题发现',
		'files': '文件',
		'dataMutation': '数据写入',
		'uiChange': '界面变更',
		'initialized': '任务已创建',
		'context_ready': '需求已整理',
		'planned': '计划已制定',
		'reviewing': '计划评审中',
		'plan_approved': '计划已通过',
		'coding': '开发中',
		'code_review': '代码评审中',
		'verifying': '验证中',
		'pr_ready': '可交付',
		'aborted': '已终止',
		'failed': '失败',
		'requirement': '需求',
		'architecture': '架构',
		'plan-review': '计划评审',
		'branch-review': '分支评审',
		'verify': '验证',
		'lead': '负责人',
		'covered': '已覆盖',
		'passed': '通过',
		'blocked': '受阻',
		'not-covered': '未覆盖',
		'committed': '已提交',
		'pending': '待开始',
		'coded': '已实现',
		'reviewed': '已评审',
		'verified': '已验证',
		'Financial, sensitive or irreversible operation': '涉及资金、敏感数据或不可逆操作',
		'Permission change': '权限变更',
		'Missing acceptance criteria': '缺少验收条件',
		'Complex delivery': '复杂交付',
		'permissionChange': '权限变更',
		'crossRepository': '跨仓库改动',
		'sharedComponent': '共享组件变更',
		'apiContractChange': '接口契约变更',
	})
);
export function label(value: string) {
	return labels.get(value) ?? value;
}
export function eventLabel(value: string) {
	return value === '检查失败 · failed' ? '检查失败' : value.split(' · ').map(label).join(' · ');
}
export function decisionTitle(d: NonNullable<Summary['pendingDecision']>) {
	if (d.action === 'revise') return '等待修订方案';
	return (d.subject ?? (d.stage === 'architecture' ? '架构方案' : '需求范围')) + (d.digest ? '待确认' : '待澄清');
}
