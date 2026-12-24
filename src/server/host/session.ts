import { lstat, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { createQueryApp } from '../../core/create-app.js';
import { taskHead } from '../../core/portable/artifacts.js';
import { assertValidJiraKey } from '../../core/shared/validation.js';
import { claimHostControl, lockDir } from '../../core/state/write-lock.js';
import { askHostedApproval } from './approval.js';
import { startCodex } from './codex.js';

export async function connectLead(
	root: string,
	key: string,
	notice: Parameters<typeof startCodex>[4],
	onExit: () => void,
	existingRun?: string
) {
	const { taskStore, stateRoot, config, orchestrator } = await createQueryApp(root);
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
		if (!existingRun && existing) throw Error('仅能托管新任务。');
		async function validateHandoff() {
			const { progress: p, issue } = await taskStore.loadTask(key);
			if (
				p.jiraKey !== key ||
				issue.key !== key ||
				p.runId !== existingRun ||
				!p.portable?.leadSessionId ||
				p.portable.runId !== existingRun ||
				p.targetRoot !== root ||
				p.awaitingBase ||
				p.status === 'aborted'
			)
				throw Error('任务与当前项目或运行不匹配。');
			await orchestrator.portable.ensureIdle(key);
			const git = simpleGit(root);
			const status = await git.status();
			if (!status.isClean() || status.current !== p.branch || (await git.revparse(['HEAD'])) !== taskHead(p))
				throw Error('请先核对分支和提交。');
			await orchestrator.resumeTask(key);
			return p.portable.leadSessionId;
		}
		if (
			existingRun &&
			(!existing?.isDirectory() || (await realpath(taskStore.taskDir(key))) !== taskStore.taskDir(key))
		)
			throw Error('任务目录不可用。');
		const original = existingRun ? await validateHandoff() : undefined;
		const client = await startCodex(
			root,
			stateRoot,
			key,
			control.token,
			notice,
			() => {
				onExit();
				void release().catch(() => {});
			},
			!!existingRun
		);
		let runId = existingRun;
		let first = !!existingRun;
		async function check() {
			const progress = await taskStore.loadProgress(key);
			if (!progress && !runId) return;
			if (
				!progress?.runId ||
				progress.targetRoot !== root ||
				progress.jiraKey !== key ||
				progress.portable?.leadSessionId !== (original ?? client.threadId) ||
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
				if (first) {
					if ((await validateHandoff()) !== original) throw Error('接管前任务已变化。');
					first = false;
				}
				return client.start(text);
			},
			async approval() {
				await check();
				return askHostedApproval(control, taskStore, key, client.threadId, original);
			},
		};
	} catch (error) {
		await release();
		throw error;
	}
}
