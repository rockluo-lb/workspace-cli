import { Alert, Tag, Typography } from 'antd';
import type { PalaceOperation, PalaceView } from '../../../src/contracts/palace';
import { Disclosure } from '../shared/Disclosure';
import s from './Palace.module.css';
const steps = { bind: '确认绑定', migrate: '备份并导入', enable: '启用项目库', rollback: '导出增量并回退' };
function total(counts: PalaceView['user']) {
	return counts.approved + counts.pending + counts.rejected;
}
function actions(mode: PalaceView['mode']): PalaceOperation[] {
	switch (mode) {
		case 'changed':
		case 'unbound':
			return ['bind'];
		case 'staged':
			return ['enable', 'migrate', 'rollback'];
		case 'active':
			return ['rollback'];
		default:
			return ['migrate'];
	}
}
export function ProjectSettings({ data, mock }: { data: PalaceView; mock?: boolean }) {
	const { mode, stale, driver, fts, workspace, projectId, scan, revision } = data;
	return (
		<>
			<Disclosure title="工作区详情">
				<p>
					私人经验 {total(data.user)} 条 · 项目经验 {total(data.project)} 条
				</p>
				<div className={s.row}>
					<span>工作区 {workspace}</span>
					<span>
						目录标识 ·{' '}
						<Typography.Text copyable={{ text: projectId }}>{projectId.slice(0, 16)}</Typography.Text>
					</span>
					<Tag>{!driver ? 'SQLite 不可用' : fts ? 'SQLite · FTS5' : 'SQLite · 仅精确匹配'}</Tag>
				</div>
			</Disclosure>
			<section>
				<h2>记忆迁移</h2>
				{stale && <Alert type="warning" title="旧记录有变化，需重新导入并核对。" />}
				<Disclosure title={`查看迁移详情与操作 · 当前目录 ${total(scan.eligible)} 条`}>
					<p>
						旧文件共 {scan.total} 条，仅导入当前工作区的 {total(scan.eligible)} 条。以下记录保留在原文件中。
					</p>
					<div className={s.row}>
						<span>全局 {scan.global}</span>
						<span>缺少作用域 {scan.missingScope}</span>
						<span>其他工作区 {scan.other}</span>
						<span>格式异常或重复 {scan.invalid}</span>
					</div>
					{driver && (
						<>
							<p>
								在所选项目根目录执行命令，完成后点击上方「刷新」。
								{stale
									? '旧文件有变化，请重新导入并核对。'
									: mode === 'staged'
										? '请核对数量和样本后再启用。'
										: mode === 'active'
											? '回退会保留 SQLite 文件，恢复旧文件读写。'
											: '导入会先备份原文件，启用前仍使用旧文件。'}
							</p>
							{actions(mode)
								.filter((action) => !stale || action !== 'enable')
								.map((action) => (
									<div className={s.command} key={action}>
										<b>{steps[action]}</b>
										<Typography.Text code copyable>
											{(mock ? './vibe memory ' : 'vibe memory ') +
												action +
												' --revision ' +
												revision}
										</Typography.Text>
									</div>
								))}
						</>
					)}
				</Disclosure>
			</section>
		</>
	);
}
