import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { learnLessons } from '../dist/src/core/memory/backend.js';
import { resolveWorkspaceStateDir, withStateBaseDir, workspaceId } from '../dist/src/core/shared/state-paths.js';

const memorySamples = [
	[
		'PLAY-103',
		'lead',
		'resume.questions',
		'恢复时先列出尚未答复的问题。',
		'交接时应按运行编号隔离消息。',
		'中断后应先确认上次派发是否仍在执行。',
	],
	[
		'PLAY-104',
		'verify',
		'memory.references',
		'验证结论附上可复查的来源。',
		'交接时应按运行编号隔离消息。',
		'引用经验前应检查审批状态和所属项目。',
	],
	[
		'PLAY-105',
		'plan-review',
		'sharing.scope',
		'范围变更时单列新增读者。',
		'扩大阅读范围前应明确需要脱敏的字段。',
		'公开摘要应排除对话原文与个人信息。',
	],
];
export async function populate(root, state, env) {
	const run = (file, args, input) =>
		JSON.parse(
			execFileSync(file, args, { cwd: root, env, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] })
		);
	const vibe = (args, input) => run('./vibe', [...args, '--json'], input);
	const scope = workspaceId(root);
	console.log('Mock 项目', scope, root);
	const start = (key) =>
		existsSync(join(resolveWorkspaceStateDir(root, state), 'tasks', key))
			? undefined
			: run('./play', ['start', key]);
	start('PLAY-101');
	start('PLAY-102');
	const coding = start('PLAY-110');
	if (coding) {
		const criteria = coding.records.find((r) => r.title === 'Build Context').value.acceptanceCriteria;
		const summary = '按 kind 输出交接决定和问题，过滤当班备注，保留原文和顺序。';
		vibe(
			['plan', 'PLAY-110', '--from', '-'],
			JSON.stringify({
				summary,
				spec: {
					objective: summary,
					verificationMethods: Object.fromEntries(criteria.map((c) => [c.id, ['integration']])),
				},
				steps: [
					{
						title: '分类交接记录',
						description: summary,
						expectedFiles: ['playground/shift/handoff.mjs'],
						acceptanceIds: criteria.map((c) => c.id),
						verifyCommands: ['node playground/shift/handoff.mjs'],
					},
				],
			})
		);
		vibe(['review', 'PLAY-110']);
	}
	for (const [key, role, topic, value, review, finding] of memorySamples) {
		const started = start(key);
		if (!started) continue;
		vibe([
			'memory',
			'propose',
			'--task',
			key,
			'--topic',
			topic,
			'--role',
			role,
			'--value',
			value,
			'--source',
			key + ':demo',
		]);
		const source = key + ':mock';
		const item = { scope, source, kind: 'review', text: review };
		const result = await withStateBaseDir(state, () =>
			learnLessons(
				root,
				key,
				[
					item,
					{ ...item, kind: 'finding', text: finding },
					item,
					{ ...item, source: '' },
					{ ...item, scope: 'other' },
				],
				true
			)
		);
		assert.equal(result.outcomes.DROP, 2);
		assert.equal(result.outcomes.DEFER, 1);

		if (key === 'PLAY-105') {
			const id = started.records.find((r) => r.title === 'Build Context').value.acceptanceCriteria[0].id;
			const summary =
				'仅在 playground/shift/README.md 说明支援组可阅读已确认决定的匿名交接摘要，排除备注、未决问题和原始对话，不实际开放权限。';
			const result = vibe(
				['plan', key, '--from', '-'],
				JSON.stringify({
					summary,
					spec: { objective: summary, verificationMethods: { [id]: ['static'] } },
					steps: [
						{
							title: '说明跨组摘要边界',
							description: summary,
							expectedFiles: ['playground/shift/README.md'],
							acceptanceIds: [id],
							verifyCommands: ['git diff --check'],
						},
					],
				})
			);
			assert.ok(result.records[0].value.decision);
		}
	}
}
