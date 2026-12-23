import { documentPath } from '../../contracts/knowledge.js';
import { access } from '../../core/memory/backend.js';
import { digest } from '../../core/memory/identity.js';
import { prepareRewrite } from '../../core/memory/knowledge-document.js';
import { learningView } from '../../core/memory/learning.js';
import { withMemoryLock } from '../../core/memory/palace.js';
import { unsafeInput } from '../../core/memory/policy.js';
import { syncProjectGuidance } from '../../core/memory/project-guidance.js';
import { indexLesson } from '../../core/memory/search-index.js';
import { audit, review } from '../../core/memory/store.js';
import { loadProjectRules } from '../../core/repo/project-rules.js';
import { workspaceId } from '../../core/shared/state-paths.js';

export async function rewriteKnowledge(
	root: string,
	input: { workspace: string; revision: string; target: string },
	change?: 'direct' | { base: string; content: string; lines: string }
) {
	if (input.workspace !== workspaceId(root) || !documentPath.safeParse(input.target).success)
		throw Error('Invalid publication');
	const result = await withMemoryLock(() =>
		access(root, !!change, (rows, target) => {
			if (!target) throw Error('Inactive project');
			const { lib, actor } = target;
			const item = learningView(root, lib.db, actor, rows).find((row) => row.revision === input.revision);
			if (
				!item?.knowledge ||
				(item.knowledge.published && item.knowledge.target !== input.target) ||
				item.paused ||
				item.state === 'rejected' ||
				item.status === 'rejected'
			)
				throw Error('Stale proposal');
			if (change === 'direct' && item.knowledge.target !== input.target) throw Error('Invalid target');
			const edit = change === 'direct' ? { meta: item.knowledge, rule: item.text } : change;
			const patch = prepareRewrite(root, input.target, item.revision, edit);
			if (patch.kind === 'source')
				return {
					target: input.target,
					title: item.knowledge.title,
					scenario: item.knowledge.scenario,
					rule: item.text,
					comparison: item.knowledge.comparison,
					...patch,
				};
			if (unsafeInput(patch.rule)) throw Error('Unsafe rule excerpt');
			const meta = {
				...item.knowledge,
				anchor: undefined,
				documentHash: undefined,
				strategy: undefined,
				target: input.target,
				published: patch.hash,
				excerptLines: patch.count,
			};
			review(lib, actor, item.id, 'approved', input.workspace);
			lib.db
				.prepare('UPDATE revision SET applies_to=?,text=?,content_hash=? WHERE memory_id=? AND version=1')
				.run(JSON.stringify(meta), input.target, digest(JSON.stringify([item.kind, input.target])), item.id);
			audit(lib.db, actor, 'publish', item.id, item.revision, patch.hash);
			patch.apply();
			if (lib.indexed) indexLesson(lib.db, item.id, input.target, root);
			return { target: input.target, linked: true };
		})
	);
	if (change) {
		try {
			if (await syncProjectGuidance(root, await loadProjectRules(root, []))) throw Error();
		} catch {
			return { ...result, warning: '文件已写入，项目规范索引将在下次任务同步。' };
		}
	}
	return result;
}
