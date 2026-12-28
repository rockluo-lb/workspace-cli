import { Button, Empty, message, Modal, Progress, Space, Table, Tag } from 'antd';
import { Link, useLocation } from 'react-router';
import { type Summary } from '../../../src/contracts/dashboard';
import { client } from '../api/client';
import { deleteTask } from '../api/tasks';
import s from '../shared/style.module.css';
import { decisionTitle, statusLabels } from '../shared/taskLabels';
import { destination, taskId } from './taskLinks';
function badgeColor(state: string) {
	if (state === 'Ready') return 'green';
	if (state === 'Blocked') return 'red';
	if (state === 'Awaiting Decision') return 'gold';
	return state === 'Aborted' ? 'default' : 'blue';
}
export function TaskTable({
	tasks,
	workspace,
	projectName,
	filtered,
	readOnly = false,
}: {
	tasks: Summary[];
	workspace: string;
	projectName: (task: Summary) => string;
	filtered: boolean;
	readOnly?: boolean;
}) {
	const { pathname } = useLocation();
	const decisions = pathname === '/decisions';
	const acceptance = pathname === '/acceptance';
	const home = !decisions && !acceptance;
	const [modal, modalHolder] = Modal.useModal();
	const [notice, noticeHolder] = message.useMessage();
	function confirmDelete(task: Summary) {
		modal.confirm({
			title: '删除 ' + task.jiraKey + ' 的本地记录？',
			content: (
				<>
					<p>
						<strong>{task.title}</strong>
					</p>
					<p>
						项目 {task.project} · 工作区 {task.workspace}
					</p>
					<p>
						将永久删除本次任务的需求快照、计划、进度、日志和验收报告，无法恢复。代码、Git
						分支、记忆库及其他项目的同名任务会保留。
					</p>
				</>
			),
			okText: '删除记录',
			cancelText: '取消',
			okButtonProps: { danger: true },
			focusable: { autoFocusButton: 'cancel' },
			async onOk() {
				try {
					await deleteTask(task);
					client.removeQueries({ queryKey: [task.workspace, task.jiraKey] });
					client.removeQueries({
						queryKey: ['report'],
						predicate: ({ queryKey }) => queryKey[2] === task.jiraKey && queryKey[3] === task.runId,
					});
					void client.invalidateQueries({ queryKey: ['lookup', task.jiraKey] });
					void notice.success('已删除 ' + task.project + ' · ' + task.jiraKey + ' 的本地记录');
				} catch (error) {
					void notice.error(error instanceof Error ? error.message : '删除未完成，请刷新列表。');
				} finally {
					await client.invalidateQueries({ queryKey: ['overview'] });
				}
			},
		});
	}
	return (
		<>
			{' '}
			{modalHolder}
			{noticeHolder}
			<Table<Summary>
				rowKey={taskId}
				pagination={tasks.length > 12 ? { pageSize: 12, showSizeChanger: false } : false}
				scroll={{ x: 800 }}
				dataSource={tasks}
				locale={{
					emptyText: (
						<Empty
							image={Empty.PRESENTED_IMAGE_SIMPLE}
							description={filtered ? '没有匹配的任务' : decisions ? '暂无待决策事项' : '本机暂无任务'}
						/>
					),
				}}
				columns={[
					{
						title: '任务',
						width: '34%',
						render: (_, t) => (
							<Link className={s.title} to={destination(t, pathname, workspace)}>
								<b>{t.jiraKey}</b>
								<small title={t.workspace}>{projectName(t)}</small>
								{t.title}
								{t.pendingTodos > 0 && <Tag color="orange">待确认 {t.pendingTodos}</Tag>}
							</Link>
						),
					},
					{
						title: '状态',
						render: (_, t) => (
							<Tag color={badgeColor(t.displayStatus)}>{statusLabels[t.displayStatus]}</Tag>
						),
					},
					...(decisions
						? [
								{
									title: '待办事项',
									render: (_: unknown, t: Summary) =>
										t.pendingDecision && decisionTitle(t.pendingDecision),
								},
							]
						: [
								{
									title: '已提交步骤',
									width: 150,
									render: (_: unknown, t: Summary) => (
										<div className={s.progress}>
											<Progress
												percent={t.steps.total ? (100 * t.steps.committed) / t.steps.total : 0}
												showInfo={false}
												size="small"
											/>
											{t.steps.committed}/{t.steps.total}
										</div>
									),
								},
								{
									title: '逐项验收',
									render: (_: unknown, t: Summary) =>
										t.acceptance
											? t.acceptance.passed + ' / ' + t.acceptance.total + ' 通过'
											: '未启用',
								},
							]),
					{
						title: '操作',
						render: (_, t) => (
							<Space size={8} style={{ whiteSpace: 'nowrap' }}>
								<Link to={destination(t, pathname, workspace)}>
									{acceptance
										? '查看验收'
										: t.pendingDecision
											? '查看决策'
											: t.blocker
												? '查看阻塞'
												: '查看详情'}{' '}
									→
								</Link>
								{home && !readOnly && (
									<Button
										size="small"
										type="text"
										danger
										disabled={!t.canDelete}
										title={!t.canDelete ? '有执行中的 Agent，暂不可删除' : '删除本地任务记录'}
										aria-label={'删除 ' + projectName(t) + ' ' + t.jiraKey + ' 的本地记录'}
										onClick={() => confirmDelete(t)}
									>
										删除
									</Button>
								)}
							</Space>
						),
					},
				]}
			/>
		</>
	);
}
