import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Spin, Typography } from 'antd';
import { useState } from 'react';
import { type SkillDocument } from '../../../src/contracts/user-skills';
import { userSkill, userSkills } from '../api/memory';
import { Disclosure } from '../shared/Disclosure';
import s from './Palace.module.css';
import { SkillEditor } from './SkillEditor';
import { CopySkill, ImportDirectory, LinkedSkills } from './SkillImports';
export default function UserSkills() {
	const q = useQuery({
		queryKey: ['user-skills'],
		queryFn: userSkills,
		refetchInterval: false,
		refetchOnWindowFocus: false,
	});
	const [editor, setEditor] = useState<{ initial?: SkillDocument }>();
	const read = useMutation({ mutationFn: userSkill, onSuccess: (initial) => setEditor({ initial }) });
	const data = q.data;
	return (
		<section>
			<div className={s.heading}>
				<h2>
					用户记忆目录 · Skills{' '}
					{data && <small>{data.names.length + data.links.reduce((n, l) => n + l.items.length, 0)} 个</small>}
				</h2>
				<div className={s.row}>
					<Button type="text" loading={q.isFetching} onClick={() => void q.refetch()}>
						刷新列表
					</Button>
					{data && <ImportDirectory refresh={q.refetch} />}
					<Button type="primary" disabled={!data || read.isPending} onClick={() => setEditor({})}>
						新建 Skill
					</Button>
				</div>
			</div>
			{q.isPending && <Spin />}
			{q.isError && (
				<Alert
					type="error"
					title="无法打开用户目录，请检查 VIBE_STATE_ROOT 和目录权限。"
					description={q.error.message}
				/>
			)}
			{read.error && <Alert type="error" title={read.error.message} />}
			{data && (
				<>
					<Disclosure title="查看本地目录与使用方式">
						<p>
							当前用户跨项目共享，无需绑定项目。将引用参数追加到 <code>vibe start</code>{' '}
							命令即可在新任务中使用。
						</p>
						<Typography.Text type="secondary" copyable>
							{data.directory}
						</Typography.Text>
					</Disclosure>
					{!data.names.length && !data.links.length && (
						<Empty
							image={Empty.PRESENTED_IMAGE_SIMPLE}
							description="目录为空，可导入本机目录或新建 Skill。"
						/>
					)}
					{data.names.length > 0 && <h3>自建 Skill</h3>}
					{data.names.map((name) => {
						const file = data.directory + '/' + name + '/SKILL.md';
						return (
							<div className={s.skill} key={name}>
								<strong>{name}</strong>
								<div className={s.row}>
									<CopySkill file={file} />
									<Button
										loading={read.isPending && read.variables === name}
										disabled={read.isPending}
										onClick={() => read.mutate(name)}
									>
										查看 / 编辑
									</Button>
								</div>
							</div>
						);
					})}
					{data.links.map((link) => (
						<LinkedSkills key={link.id} link={link} refresh={q.refetch} />
					))}
				</>
			)}
			{editor && <SkillEditor initial={editor.initial} refresh={q.refetch} close={() => setEditor(undefined)} />}
		</section>
	);
}
