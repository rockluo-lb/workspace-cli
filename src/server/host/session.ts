import { lstat, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createQueryApp } from '../../core/create-app.js';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { claimHostControl, lockDir } from '../../core/state/write-lock.js';
import { askHostedApproval } from './approval.js';
import { startCodex } from './codex.js';

export async function connectLead(
	root: string,
	key: string,
	notice: Parameters<typeof startCodex>[4],
	onExit: () => void
) {
	const { taskStore, stateRoot, config } = await createQueryApp(root);
	assertValidJiraKey(key, config.jira.allowedPrefixes);
	const base = path.dirname(path.dirname(stateRoot));
	if (base === root || base.startsWith(root + path.sep) || (await realpath(root)) !== root)
		throw Error('请从项目目录启动，状态库须独立于工作区。');
	const control = await claimHostControl(stateRoot, key);
	let releasing: Promise<void> | undefined;
	const release = async () => {
		return (releasing ??= control.release());
	};
	try {
		await mkdir(stateRoot, { recursive: true });
		if ((await realpath(stateRoot)) !== stateRoot || (await realpath(lockDir(stateRoot))) !== lockDir(stateRoot))
			throw Error('状态目录路径不匹配。');
		const existing = await lstat(taskStore.taskDir(key)).catch((err: NodeJS.ErrnoException) => {
			if (err.code !== 'ENOENT') throw err;
		});
		if (existing) throw Error('仅能托管新任务。');
		const client = await startCodex(root, stateRoot, key, control.token, notice, () => {
			onExit();
			void release().catch(() => {});
		});
		let runId: string | undefined;
		async function check() {
			const progress = await taskStore.loadProgress(key);
			if (!progress && !runId) return;
			if (
				!progress?.runId ||
				progress.targetRoot !== root ||
				progress.jiraKey !== key ||
				progress.portable?.leadSessionId !== client.threadId ||
				progress.portable.runId !== progress.runId ||
				(runId && runId !== progress.runId)
			)
				throw Error('任务与当前 Lead 不一致。');
			runId = progress.runId;
			return runId;
		}
		return {
			key,
			threadId: client.threadId,
			redactToken: (text: string) => text.replaceAll(control.token, '[redacted]'),
			check,
			interrupt: client.interrupt,
			async close() {
				await client.close();
				await release();
			},
			async start(text: string) {
				await check();
				return client.start(text);
			},
			async approval() {
				await check();
				return askHostedApproval(control, taskStore, key, client.threadId);
			},
		};
	} catch (error) {
		await release();
		throw error;
	}
}
