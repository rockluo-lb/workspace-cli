import path from 'node:path';
import { z } from 'zod';
import { rewriteKnowledge } from '../../application/commands/publish-knowledge.js';
import { dashboardPlayground } from '../../application/queries/dashboard/playgrounds.js';
import { redact } from '../../application/queries/files.js';
import { memoryReview, projectMemory } from '../../application/queries/project-memory.js';
import { taskWorkspaces } from '../../application/queries/task-workspaces.js';
import { memoryDecision } from '../../contracts/memory-decision.js';
import { recallRequest, recallResult } from '../../contracts/recall.js';
import { addPrivateLesson, reviseLearning, setLessonStatus } from '../../core/memory/backend.js';
import { editAndApprove } from '../../core/memory/knowledge.js';
import { propose, resolveProposal, undoPreference } from '../../core/memory/preferences.js';
import { recall } from '../../core/memory/retrieval.js';
import { withStateBaseDir, workspaceId } from '../../core/shared/state-paths.js';
import { api, type RouteContext } from './context.js';
export function registerMemoryRoutes({ app, root, csrf, host }: RouteContext) {
	async function memoryTarget(query: unknown) {
		const { workspace } = z.object({ workspace: z.string().optional() }).parse(query);
		if (workspace === 'user') return { root: { privateRoot: root }, projects: [], base: undefined };
		const projects = await taskWorkspaces();
		const local = { root, id: workspaceId(root), name: path.basename(root) };
		const fallback = projects.length === 1 ? projects[0]! : local;
		if (!projects.some((p) => p.id === local.id)) projects.push(local);
		const project = await dashboardPlayground();
		const mock = project?.workspace === workspace ? project : undefined;
		const selected = mock ?? (workspace ? projects.find((p) => p.id === workspace) : fallback);
		if (!selected) return;
		return {
			root: selected.root,
			base: mock?.base,
			projects: [
				...projects.map(({ id, name }) => ({ id, name: redact(name) })),
				...(project ? [{ id: project.workspace, name: 'Mock 演练', playground: true }] : []),
			],
		};
	}
	app.post(api + '/memory/decisions', async (req, reply) => {
		if (
			req.headers.origin !== 'http://' + host ||
			req.headers['x-vibe-csrf'] !== csrf ||
			Object.keys(req.query as object).length
		)
			return reply.code(403).send();
		const parsed = memoryDecision.safeParse(req.body);
		if (!parsed.success) return reply.code(400).send();
		const input = parsed.data;
		const selected = await memoryTarget({ workspace: input.workspace });
		if (!selected) return reply.code(404).send();
		const { root } = selected;
		try {
			return await withStateBaseDir(selected.base, async () => {
				switch (input.type) {
					case 'editKnowledge':
						if (typeof root !== 'string') throw Error();
						await editAndApprove(root, input.revision, input.fields);
						break;
					case 'applyKnowledge': {
						if (typeof root !== 'string') throw Error();
						const result = await rewriteKnowledge(root, input, 'direct');
						if ('warning' in result) return reply.send({ warning: result.warning });
						break;
					}
					case 'addLesson':
						if (typeof root === 'string') throw Error();
						await addPrivateLesson(root.privateRoot, input.text);
						break;
					case 'addPreference': {
						const result = await propose(root, {
							topic: input.topic,
							value: input.value,
							source: 'manual',
						});
						if (result.outcome === 'DROP')
							return reply.code(409).send({ error: '偏好重复或包含敏感内容。' });
						break;
					}
					case 'lesson':
						await setLessonStatus(root, input.id, input.status, input.revision);
						break;
					case 'correction':
						await reviseLearning(root, input.revision, input.action);
						break;
					case 'preference':
						await resolveProposal(root, input.revision, input.choice);
						break;
					case 'undoPreference':
						await undoPreference(root, input.revision);
						break;
				}
				return reply.code(204).send();
			});
		} catch (error) {
			if (input.type === 'editKnowledge')
				return reply.code(409).send({ error: '保存失败，请检查候选版本、重复规则或敏感信息。' });
			if (input.type === 'applyKnowledge')
				return reply
					.code(409)
					.send({ error: '无法直接写入，请核对文件和候选是否变化，刷新后可交给宿主重写。' });
			if (
				input.type === 'addLesson' &&
				error instanceof Error &&
				['Duplicate lesson.', 'Invalid lesson.'].includes(error.message)
			)
				return reply.code(409).send({ error: '经验已存在或包含敏感内容，请检查后重试。' });
			return reply.code(409).send({ error: '未能保存决策，请核对最新记录和记忆库状态。' });
		}
	});
	app.post(api + '/memory/recall', async (req, reply) => {
		if (req.headers.origin !== 'http://' + host) return reply.code(403).send();
		const parsed = recallRequest.safeParse(req.body);
		if (!parsed.success) return reply.code(400).send();
		const selected = await memoryTarget(req.query);
		if (!selected) return reply.code(404).send();
		const result = await withStateBaseDir(selected.base, () => recall(selected.root, parsed.data));
		if (!result) return reply.code(409).send();
		return recallResult.parse({
			...result,
			selected: result.selected.map((row) => ({ ...row, text: redact(row.text), id: redact(row.id) })),
		});
	});
	app.get(api + '/memory', async (req, reply) => {
		try {
			const selected = await memoryTarget(req.query);
			if (!selected) return reply.code(404).send();
			const { root, projects } = selected;
			if (typeof root !== 'string') return { workspace: 'user', ...(await memoryReview(root)) };
			return { ...(await withStateBaseDir(selected.base, () => projectMemory(root))), projects };
		} catch (error) {
			const message = error instanceof Error ? error.message : '';
			const reason = /busy|locked/i.test(message)
				? '记忆库正忙，请稍后刷新。'
				: /private|permission|shared|EACCES/.test(message)
					? '请检查状态目录的所有者与访问权限。'
					: '记忆库或旧数据不可读，请运行 vibe memory status 检查。';
			return reply.code(503).send({ reason });
		}
	});
}
