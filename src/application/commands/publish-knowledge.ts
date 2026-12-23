import type { Publication } from '../../contracts/knowledge.js';
import { access } from '../../core/memory/backend.js';
import { digest } from '../../core/memory/identity.js';
import { prepareDocument } from '../../core/memory/knowledge-document.js';
import { learningView } from '../../core/memory/learning.js';
import { withMemoryLock } from '../../core/memory/palace.js';
import { unsafeInput } from '../../core/memory/policy.js';
import { syncProjectGuidance } from '../../core/memory/project-guidance.js';
import { indexLesson } from '../../core/memory/search-index.js';
import { audit, review } from '../../core/memory/store.js';
import { loadProjectRules } from '../../core/repo/project-rules.js';
import { workspaceId } from '../../core/shared/state-paths.js';

export async function publishKnowledge(root: string, input: Publication) {
	if (input.workspace !== workspaceId(root) || unsafeInput(input.rule)) throw Error('Invalid publication');
	const result = await withMemoryLock(() =>
		access(root, !!input.confirm, (rows, target) => {
			if (!target) throw Error('Inactive project');
			const { lib, actor } = target;
			const item = learningView(root, lib.db, actor, rows).find((row) => row.revision === input.revision);
			if (
				!item?.knowledge ||
				item.knowledge.published ||
				item.paused ||
				item.state === 'rejected' ||
				item.status === 'rejected'
			)
				throw Error('Stale proposal');
			const patch = prepareDocument(root, input.target, item.knowledge, input.rule, item.revision);
			if (input.confirm) {
				if (patch.token !== input.confirm) throw Error('Stale preview');
				const meta = { ...item.knowledge, target: input.target, published: patch.hash };
				review(lib, actor, item.id, 'approved', input.workspace);
				lib.db
					.prepare('UPDATE revision SET applies_to=?,text=?,content_hash=? WHERE memory_id=? AND version=1')
					.run(
						JSON.stringify(meta),
						input.target,
						digest(JSON.stringify([item.kind, input.target])),
						item.id
					);
				audit(lib.db, actor, 'publish', item.id, item.revision, patch.hash);
				patch.apply();
				if (lib.indexed) indexLesson(lib.db, item.id, input.target, root);
			}
			return { diff: patch.diff, token: patch.token };
		})
	);
	if (input.confirm) {
		try {
			if (await syncProjectGuidance(root, await loadProjectRules(root, []))) throw Error();
		} catch {
			return { ...result, warning: '文件已写入，项目规范索引将在下次任务同步。' };
		}
	}
	return result;
}
