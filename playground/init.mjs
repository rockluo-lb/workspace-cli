import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

if (process.argv.length !== 3 || !['init', 'demo'].includes(process.argv[2]))
	throw Error('使用 pnpm sandbox init 或 demo');
const demo = process.argv[2] === 'demo';
const repo = resolve(import.meta.dirname, '..');
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
execFileSync('pnpm', ['build'], { cwd: repo, env, stdio: 'inherit' });
const { playgroundPath, playgroundProject } = await import('../dist/src/core/shared/playground.js');
const location = playgroundPath();
const fresh = !existsSync(location);
const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim();
const baseline = 'playground/base';
if (fresh) {
	git('cat-file', '-e', 'HEAD:playground/shift/handoff.mjs');
	if (git('branch', '--list', baseline, 'feat/PLAY-*')) throw Error('已有演练分支，请先核对原工作树和状态目录。');
	mkdirSync(dirname(location), { recursive: true, mode: 0o700 });
	mkdirSync(location, { mode: 0o700 });
} else await playgroundProject();
const home = realpathSync(location);
const root = join(home, 'workspace');
const state = join(home, 'state');
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
if (fresh) {
	for (const dir of [root, state, join(home, 'browse')]) mkdirSync(dir, { mode: 0o700 });
	git('worktree', 'add', '--no-track', '-b', baseline, root, 'HEAD');
	const { resolveWorkspaceStateDir } = await import('../dist/src/core/shared/state-paths.js');
	const config = join(resolveWorkspaceStateDir(root, state), 'config.json');
	mkdirSync(dirname(config), { recursive: true, mode: 0o700 });
	writeFileSync(
		config,
		JSON.stringify({
			verify: {
				stepCommands: ['git diff --check'],
				taskCommands: [
					'git diff --check refs/heads/playground/base...HEAD',
					'node playground/shift/handoff.mjs',
				],
			},
		}),
		{ flag: 'wx', mode: 0o600 }
	);
	const write = (name, body, mode) => writeFileSync(join(root, name), body + '\n', { mode, flag: 'wx' });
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
const common = (dir) => realpathSync(git('-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
if (common(root) !== common(repo)) throw Error('演练工作树必须与 Vibe 共用 Git 仓库。');
if (demo) {
	const { populate } = await import('./demo.mjs');
	await populate(root, state, env);
}
console.log(`演练工作区  ${root}
独立状态目录  ${state}
宿主在该工作区先读 ./vibe skill，${demo ? '恢复执行 ./play resume PLAY-105' : '新任务使用 ./play start PLAY-101，已有任务使用 ./play resume PLAY-101'}
工程师另开终端执行  cd ${quote(root)} && ./vibe dashboard --allow-approvals --port 8797
关闭面板按 Ctrl+C。再次初始化复用当前仓库，演练数据独立保存在上述目录。`);
