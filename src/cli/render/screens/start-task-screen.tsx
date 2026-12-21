import { Box } from 'ink';
import { describeProfile } from '../../../core/routing/profile.js';
import type { StartTaskResult } from '../../../core/shared/types.js';
import { ScreenFrame, Section } from '../components/layout.js';
import { Badge, BulletList, KV } from '../components/primitives.js';

export function StartTaskScreen({ result }: { result: StartTaskResult }) {
	return (
		<ScreenFrame title="Start Task" eyebrow={result.jiraKey}>
			<Box>
				<Badge label={result.awaitingBase ? 'awaiting base' : 'branch created'} tone="green" />
			</Box>
			<Section title="Branch Flow">
				<KV label="Initial" value={result.initialBranch} />
				<KV label="Base" value={result.baseBranch} />
				<KV label={result.awaitingBase ? 'Planned' : 'Created'} value={result.branch} color="green" />
				<KV label="Current" value={result.currentBranch} color="green" />
			</Section>
			{result.classification ? (
				<Section title="Delivery profile">
					<BulletList items={[describeProfile(result.classification)]} />
				</Section>
			) : null}
			<Section title="Workspace">
				<KV label="Task Dir" value={result.taskDir} />
				{result.stateRoot ? <KV label="State Root" value={result.stateRoot} /> : null}
				{result.stateRootStatus ? <KV label="Root Status" value={result.stateRootStatus} /> : null}
			</Section>
			{result.planningSkills?.length ? (
				<Section title="Planning Skills">
					<BulletList items={result.planningSkills.map(({ id, snapshotPath }) => `${id}  ${snapshotPath}`)} />
				</Section>
			) : null}
			<Section title="Warnings">
				<BulletList items={result.warnings} color="yellow" />
			</Section>
		</ScreenFrame>
	);
}
