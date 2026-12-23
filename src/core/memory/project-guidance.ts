import type { ProjectRules } from '../repo/project-rules.js';
import { digest, privateEntry, resolveIdentity, type Identity } from './identity.js';
import { replaceGuidance } from './search-index.js';
import { openLibrary, transaction } from './sqlite.js';

function documents(rules: ProjectRules) {
	return [
		...(rules.agentsMd ? [{ file: 'AGENTS.md', content: rules.agentsMd, kind: 'rule' as const }] : []),
		...[...rules.applied, ...rules.onDemand].map((rule) => ({ ...rule, kind: 'rule' as const })),
		...(rules.skills ?? []).map((skill) => ({ ...skill, kind: 'skill' as const })),
	].sort((a, b) => a.file.localeCompare(b.file));
}

export async function guidanceSummary(identity: Identity) {
	if (!identity.store || !(await privateEntry(identity.store.projectDb, 'file'))) return;
	const { db } = await openLibrary(identity, 'project');
	try {
		const rows = db.prepare('SELECT file,kind,description,updated_at FROM guidance ORDER BY file').all();
		if (rows.length)
			return {
				updatedAt: String(rows[0]!.updated_at),
				sources: rows.map((r) => ({
					file: String(r.file),
					kind: String(r.kind),
					description: r.description === null ? undefined : String(r.description),
				})),
			};
	} finally {
		db.close();
	}
}

export async function syncProjectGuidance(root: string, rules: ProjectRules) {
	try {
		const sources = documents(rules);
		const identity = await resolveIdentity(root, sources.length > 0);
		if (!identity.store) return;
		const create = sources.length > 0 && !(await privateEntry(identity.store.binding, 'file'));
		if (!create && !sources.length && !(await privateEntry(identity.store.projectDb, 'file'))) return;
		const lib = await openLibrary(identity, 'project', create);
		try {
			const revision = digest(JSON.stringify(sources));
			const current = lib.db.prepare('SELECT revision FROM guidance LIMIT 1').get();
			if (current?.revision === revision || (!current && !sources.length)) return;
			transaction(lib.db, () =>
				replaceGuidance(lib.db, lib.indexed, { sources, revision, updatedAt: new Date().toISOString() })
			);
		} finally {
			lib.db.close();
		}
	} catch {
		return 'Project memory sync unavailable. Use current project files for planning and review.';
	}
}
