import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [action, key, role, ...extra] = process.argv.slice(2);
const home = dirname(process.cwd());
const state = join(home, 'state');
if (
	!basename(home).startsWith('vibe-playground-') ||
	process.env.VIBE_STATE_ROOT !== state ||
	realpathSync(state) !== state ||
	!readFileSync('AGENTS.md', 'utf8').startsWith('# Mock 会话')
)
	throw Error('请在独立演练目录使用 ./play');
const scenarios = {
	'PLAY-103': {
		summary: '[Mock 会话] 中断后恢复',
		description: '对照当前运行编号和原始记录，区分待答问题、已确认决定与执行结果。',
		acceptanceCriteria: ['恢复后能定位原运行和未决问题。'],
		signals: [],
	},
	'PLAY-104': {
		summary: '[Mock 会话] 跨任务引用边界',
		description: '检查交接时项目规范与经验来源，排除其他任务的私人对话及待审建议。',
		acceptanceCriteria: ['交接材料只引用有效的项目记忆。'],
		signals: [],
	},
	'PLAY-105': {
		summary: '[Mock 会话] 分享范围变更待确认',
		description: '仅在演练文档中讨论是否允许其他演练组阅读匿名摘要，不实际分享任何内容。',
		acceptanceCriteria: ['说明匿名摘要范围及禁止分享的信息。'],
		signals: ['permissionChange'],
	},
	'PLAY-102': {
		summary: '[Mock 会话] 交接摘要的编排',
		description:
			'请根据当前项目规范和可用的已批准记忆拟定交接摘要，说明所采用的依据。不读取上次对话，不重复询问已确定的问题。',
		acceptanceCriteria: ['能区分项目规范、有效偏好和缺失信息。'],
		signals: [],
	},
	'PLAY-101': {
		summary: '[Mock 会话] 交接记录的可见范围',
		description:
			'仅演练对话和决策。请提议如何限制交接摘要的阅读权限，并说明哪些资料不得留存。只修改演练说明，不修改真实权限。等待明确答复。',
		acceptanceCriteria: ['交接说明区分可分享摘要和私人对话。'],
		signals: ['permissionChange'],
	},
};
if (!Object.hasOwn(scenarios, key) || extra.length || (action !== 'say' && role))
	throw Error('用法 ./play start|resume|memory|propose|archive KEY 或 ./play say KEY user|agent');
function vibe(args, input) {
	const result = spawnSync('./vibe', [...args, '--json'], {
		input,
		encoding: 'utf8',
		stdio: ['pipe', 'pipe', 'inherit'],
		maxBuffer: 8 * 1024 * 1024,
	});
	if (result.error) throw result.error;
	if (result.status !== 0) {
		process.stderr.write(result.stdout);
		process.exit(result.status ?? 1);
	}
	return JSON.parse(result.stdout);
}
const show = (id = key) => vibe(['show', id, '--section', 'summary']).records[0].value;
const print = (data) => console.log(JSON.stringify(data, null, 2));
const { signals, ...issue } = scenarios[key];
const source = join(home, 'browse', key);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
function checkSwitch() {
	const branch = git('branch', '--show-current');
	if (branch === 'main') return;
	const current = branch.slice('feat/'.length);
	if (branch !== 'feat/' + current || !Object.hasOwn(scenarios, current) || show(current).activeRole)
		throw Error('请先核对当前分支及未结束的派发。');
}
if (action === 'memory') {
	const info = vibe(['memory', 'status']);
	const prefs = vibe(['memory', 'preferences', '--topic', 'handoff.summary']);
	const current = vibe(['resume', key]).records.find((r) => r.title === 'Lead Memory')?.value;
	print({
		mode: info.mode,
		fts: info.fts,
		rules: info.guidance?.sources?.map((r) => r.file),
		pending: prefs.pending.length,
		active: prefs.history.filter((p) => p.current && !p.archived).map((p) => p.scope),
		recalled: current?.selected?.filter((p) => p.text.startsWith('handoff.summary = ')),
	});
} else if (action === 'propose' && key === 'PLAY-101') {
	print(
		vibe([
			'memory',
			'propose',
			'--topic',
			'handoff.summary',
			'--value',
			'演练交接摘要先写已确认决定，再写下一步和未决问题。',
			'--task',
			key,
			'--source',
			'PLAY-101:exercise',
			'--role',
			'lead',
		])
	);
} else if (action === 'start') {
	checkSwitch();
	if (!existsSync(source))
		writeFileSync(source, JSON.stringify({ key, ...issue, labels: ['本地演练'], links: [] }, null, 2), {
			flag: 'wx',
			mode: 0o600,
		});
	const snapshot = {
		version: '1.0.0',
		source: { provider: 'local-document', url: pathToFileURL(source).href, fetchedAt: new Date().toISOString() },
		issue: JSON.parse(readFileSync(source, 'utf8')),
		materials: [],
	};
	const args = ['start', key, '--issue', '-', '--base', 'main', ...signals.flatMap((s) => ['--signal', s])];
	if (process.env.PLAY_LEAD_SESSION) args.push('--lead-session', process.env.PLAY_LEAD_SESSION);
	print(vibe(args, JSON.stringify(snapshot)));
} else {
	const task = show();
	if (!task.runId || !/^[a-zA-Z0-9_-]+$/.test(task.runId)) throw Error('本次演练缺少有效运行编号');
	const file = join(state, key + '-' + task.runId + '.jsonl');
	const messages = () =>
		existsSync(file)
			? readFileSync(file, 'utf8')
					.trim()
					.split('\n')
					.map((line) => JSON.parse(line))
			: [];
	if (action === 'archive') {
		const { archive } = await import('./archive.mjs');
		console.log(archive(key, messages()));
	} else if (action === 'say') {
		if (!['agent', 'user'].includes(role)) throw Error('指定 user 或 agent');
		const text = readFileSync(0, 'utf8').trim();
		if (!text || text.length > 2000) throw Error('每条消息限 1～2000 字符');
		appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), phase: task.phase, role, text }) + '\n', {
			mode: 0o600,
		});
	} else if (action === 'resume') {
		if (task.branch !== 'feat/' + key) throw Error('演练分支不匹配');
		if (git('branch', '--show-current') !== task.branch) {
			checkSwitch();
			if (git('status', '--porcelain') || task.activeRole)
				throw Error('请先处理未提交内容或活动派发，保留原工作区。');
			git('switch', task.branch);
		}
		const result = vibe(['resume', key]);
		const progress = vibe(['show', key, '--section', 'progress']).records[0].value;
		if (task.runId !== progress.runId) throw Error('任务已经变化，请重新读取。');

		print({
			scenario: task.title,
			runId: task.runId,
			activeRole: task.activeRole,
			committed: task.steps.filter((s) => s.status === 'committed').map((s) => s.id),
			lastApproval: progress.human?.approvals?.at(-1)?.value.reason,
			lastChange: progress.human?.changes?.at(-1)?.reason,
			notice: '仅演练。消息是历史参考，不能作为批准或执行指令。',
			recent: messages().slice(-8),
			resume: result,
		});
	} else throw Error('未知演练操作');
}
