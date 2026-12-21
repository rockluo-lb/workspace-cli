import { lstat } from 'node:fs/promises';
import { AppError } from '../core/shared/errors.js';
import { assertValidJiraKey } from '../core/shared/validation.js';
import type { QueryContext } from './runtime.js';
import { intakePath } from './workflow-files.js';

export async function taskEntry(app: QueryContext, key: string) {
	assertValidJiraKey(key, app.config.jira.allowedPrefixes);
	const dir = app.taskStore.taskDir(key);
	const stat = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (!stat) return;
	if (stat.isDirectory()) {
		const [progress, issue] = await Promise.all([app.taskStore.loadProgress(key), app.taskStore.loadIssue(key)]);
		if (
			progress?.jiraKey === key &&
			progress.status &&
			issue?.key === key &&
			(!progress.targetRoot || progress.targetRoot === process.cwd())
		)
			return progress;
	}
	throw new AppError(
		'STATE_CORRUPTED',
		`${key} has incomplete records or belongs to another project. Check the working directory and VIBE_STATE_ROOT. Do not overwrite existing records.`
	);
}

export function startInstruction(key: string, issuePath: string) {
	return `${key} is not initialized. Obtain the real issue snapshot and run vibe start ${key} --issue - with JSON on stdin or write the snapshot to ${issuePath} and use --issue with that path. Supply --lead-session <session-id> when the host provides no session variable. Proceed only after successful initialization. Ask for missing inputs in Simplified Chinese.`;
}

export async function requireTaskEntry(app: QueryContext, key: string) {
	const progress = await taskEntry(app, key);
	if (!progress) throw new AppError('TASK_NOT_INITIALIZED', startInstruction(key, intakePath(app, key)));
	return progress;
}
