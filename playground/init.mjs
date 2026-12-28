import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

if (process.argv.length !== 3 || !['init', 'demo'].includes(process.argv[2]))
	throw Error('使用 pnpm sandbox init 或 demo');
const demo = process.argv[2] === 'demo';
const repo = resolve(import.meta.dirname, '..');
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
execFileSync('pnpm', ['build'], { cwd: repo, env, stdio: 'inherit' });
const { playgroundPath, playgroundProject } = await import('../dist/src/core/shared/playground.js');
const fresh = !existsSync(playgroundPath());
if (fresh) mkdirSync(playgroundPath(), { mode: 0o700 });
else await playgroundProject();
const home = realpathSync(playgroundPath());
const root = join(home, 'workspace');
const state = join(home, 'state');
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
if (fresh) {
	for (const dir of [root, state, join(home, 'browse')]) mkdirSync(dir, { mode: 0o700 });
	const { resolveWorkspaceStateDir } = await import('../dist/src/core/shared/state-paths.js');
	const config = join(resolveWorkspaceStateDir(root, state), 'config.json');
	mkdirSync(dirname(config), { recursive: true, mode: 0o700 });
	writeFileSync(
		config,
		JSON.stringify({
			verify: {
				stepCommands: ['git diff --check'],
				taskCommands: ['git diff --check main...HEAD', 'git grep -q 交接 HEAD -- README.md'],
			},
		}),
		{ flag: 'wx', mode: 0o600 }
	);
	const git = (...args) => execFileSync('git', args, { cwd: root, env });
	git('init', '-b', 'main');
	git('config', 'user.name', 'Vibe Playground');
	git('config', 'user.email', 'playground@example.invalid');
	git('config', 'commit.gpgsign', 'false');
	const write = (name, body, mode = 0o600) => writeFileSync(join(root, name), body + '\n', { mode, flag: 'wx' });
	write(
		'AGENTS.md',
		`# Mock 会话 · 仅演练，非真实业务

This is a simulated conversation. Identify it as Mock on entry and after resuming. Reply normally in Simplified Chinese. Read ./play resume KEY before continuing an existing exercise. Only Lead logs actual exercise messages with ./play say KEY user and ./play say KEY agent on stdin. Workers return their results directly to Lead. Keep unrelated chat out. On resume, check active assignments and current receipts before continuing. Only the host may contact a worker. Never restart a task to recover a conversation. Never invent a human reply, approval or worker result.

只在此目录工作。所有宿主和子任务使用本目录的 ./vibe，跨终端也使用同一路径。
仅记录演练中的任务相关信息，禁止复制私人会话、凭据或真实业务资料。
交接时使用中文，明确区分已记录的决定与已执行的操作。无需登录、联网或发布。`
	);
	write('README.md', '# 协作记录演练\n\n本目录只用于观察任务、决策和记忆。演练结果不作为业务验收证据。');
	for (const dir of ['.cursor/rules', '.agents/skills/mock-handoff']) mkdirSync(join(root, dir), { recursive: true });
	write(
		'.cursor/rules/handoff.mdc',
		'---\ndescription: 演练交接的可见范围\nalwaysApply: true\n---\n交接摘要仅引用演练材料。待决问题独立列出，消息不能作为批准依据。'
	);
	write(
		'.agents/skills/mock-handoff/SKILL.md',
		'---\nname: mock-handoff\ndescription: Resume a mock handoff from recorded decisions.\n---\nRead the current run and separate pending questions from confirmed decisions. Reply in Simplified Chinese.'
	);
	git('add', '.cursor', '.agents');
	git('add', 'AGENTS.md', 'README.md');
	git('commit', '-m', 'chore: initialize local collaboration exercise');
	appendFileSync(join(root, '.git/info/exclude'), '\n/vibe\n/play\n');
	const launch = (file) =>
		[
			'#!/bin/sh',
			'set -eu',
			'echo "[Mock 会话] 仅供本地演练，非业务任务" >&2',
			'cd ' + quote(root),
			'export VIBE_STATE_ROOT=' + quote(state),
			'unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR VIBE_JIRA_FIXTURES',
			'exec ' + quote(process.execPath) + ' ' + quote(join(repo, file)) + ' "$@"',
		].join('\n');
	write('vibe', launch('dist/src/cli/index.js'), 0o700);
	write('play', launch('playground/session.mjs'), 0o700);
}
if (demo) {
	const { populate } = await import('./demo.mjs');
	await populate(root, state, env);
}
console.log(`演练工作区  ${root}
独立状态目录  ${state}
宿主在该工作区先读 ./vibe skill，${demo ? '恢复执行 ./play resume PLAY-105' : '新任务使用 ./play start PLAY-101，已有任务使用 ./play resume PLAY-101'}
工程师另开终端执行  cd ${quote(root)} && ./vibe dashboard --allow-approvals --port 8797
关闭面板按 Ctrl+C。再次初始化复用当前仓库，临时目录可能被系统回收。`);
