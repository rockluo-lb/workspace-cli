import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Drawer, Image, Spin, Tag } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import type { Task } from '../../../../src/contracts/dashboard';
import { artifactUrl, report } from '../../api/tasks';

import { SafeText } from '../TaskText';
import s from './Evidence.module.css';
import type { currentScreenshots } from './screenshots';
import { screenshotInfo, type Shot } from './screenshots';
function ShotCaption({ shot }: { shot: Shot }) {
	return (
		<>
			<strong>
				{shot.mock !== undefined && (
					<Tag color={shot.mock ? 'orange' : 'blue'}>{shot.mock ? '模拟数据' : '实页截图'}</Tag>
				)}
				{shot.title}
			</strong>
			{shot.observations && <span>{[...shot.observations].join(' · ')}</span>}
			{shot.criteria && <small>{[...shot.criteria].join(' · ')}</small>}
		</>
	);
}

export function Preview({
	task,
	shots,
	id,
	onSelect,
}: {
	task: Task;
	shots: ReturnType<typeof currentScreenshots>;
	id: string;
	onSelect: (id: string) => void;
}) {
	const [params] = useSearchParams();
	const workspace = params.get('workspace');
	const file = task.artifacts.find((a) => a.id === id);
	const [failedId, setFailedId] = useState('');
	const isImage = file?.type.startsWith('image/');
	const q = useQuery({
		queryKey: ['report', workspace, task.jiraKey, task.runId, id],
		queryFn: () => report(task.jiraKey, id, workspace),
		enabled: !!file && !isImage,
		refetchInterval: false,
	});
	if (isImage) {
		const retained = !shots.has(id);
		const group: Shot[] = retained
			? task.artifacts
					.filter((a) => a.type.startsWith('image/') && !shots.has(a.id))
					.map((a) => ({ id: a.id, title: a.name, ...screenshotInfo(a.name, task.jiraKey) }))
			: [...shots.values()];
		return (
			<Image.PreviewGroup
				items={group.map((shot) => ({ src: artifactUrl(task.jiraKey, shot.id, workspace), alt: shot.title }))}
				preview={{
					open: true,
					current: group.findIndex((shot) => shot.id === id),
					onChange: (index) => {
						setFailedId('');
						onSelect(group[index]!.id);
					},
					onOpenChange: (open) => {
						if (!open) {
							setFailedId('');
							onSelect('');
						}
					},
					imageRender: (image, { current }) => (
						<div style={{ display: 'contents' }} onErrorCapture={() => setFailedId(id)}>
							{failedId === id ? <Alert type="warning" title="文件缺失或暂不可读" /> : image}
							<div key={current} className={s.shotCaption} aria-live="polite">
								{retained && <small>留存图片 · 不代表当前验收结果</small>}
								<ShotCaption shot={group[current]!} />
							</div>
						</div>
					),
				}}
			/>
		);
	}
	return (
		<Drawer open={!!id} onClose={() => onSelect('')} title={file?.name ?? '证据不可用'} size="large">
			{!file || q.isError ? (
				<Alert type="warning" title="文件缺失或暂不可读" />
			) : q.isPending ? (
				<Spin />
			) : (
				<SafeText text={q.data} />
			)}
		</Drawer>
	);
}
export function ScreenshotGallery({
	task,
	shots,
	onSelect,
}: {
	task: Task;
	shots: ReturnType<typeof currentScreenshots>;
	onSelect: (id: string) => void;
}) {
	const [params] = useSearchParams();
	const [all, setAll] = useState(false);
	if (!shots.size) return null;
	return (
		<div className={s.gallery}>
			<div className={s.heading}>
				<h2>
					验证截图 <small>{shots.size}</small>
				</h2>
				{shots.size > 4 && (
					<Button type="link" size="small" aria-expanded={all} onClick={() => setAll(!all)}>
						{all ? '收起' : '查看全部 ↗'}
					</Button>
				)}
			</div>
			<div className={s.screenshots}>
				{[...shots.values()].slice(0, all ? shots.size : 4).map((shot) => (
					<button
						key={shot.id}
						type="button"
						onClick={() => onSelect(shot.id)}
						aria-label={'放大查看' + shot.title}
					>
						<Image
							preview={false}
							width="100%"
							loading="lazy"
							alt={shot.title}
							src={artifactUrl(task.jiraKey, shot.id, params.get('workspace'))}
						/>
						<ShotCaption shot={shot} />
					</button>
				))}
			</div>
		</div>
	);
}
