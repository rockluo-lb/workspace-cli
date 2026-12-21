import { randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import type { ProjectRules } from '../repo/project-rules.js';
import { digest, privateEntry, resolveIdentity, type Identity } from './identity.js';

function documents(rules: ProjectRules) {
	return [
		...(rules.agentsMd ? [{ file: 'AGENTS.md', content: rules.agentsMd, kind: 'rule' as const }] : []),
		...[...rules.applied, ...rules.onDemand].map((rule) => ({ ...rule, kind: 'rule' as const })),
		...(rules.skills ?? []).map((skill) => ({ ...skill, kind: 'skill' as const })),
	].sort((a, b) => a.file.localeCompare(b.file));
}

// Project sources are a replaceable local mirror, independent of curated lessons and migration mode.
async function load(identity: Identity) {
	if (!identity.store) return;
	const file = identity.store.projectDb + '.guidance.json';
	if (!(await privateEntry(file, 'file'))) return;
	return JSON.parse(await readFile(file, 'utf8')) as {
		revision: string;
		updatedAt: string;
		sources: ReturnType<typeof documents>;
	};
}

export async function guidanceSummary(identity: Identity) {
	const saved = await load(identity);
	if (saved?.sources.length)
		return {
			updatedAt: saved.updatedAt,
			sources: saved.sources.map(({ file, kind, description }) => ({ file, kind, description })),
		};
}

export async function syncProjectGuidance(root: string, rules: ProjectRules) {
	try {
		const sources = documents(rules);
		const identity = await resolveIdentity(root, sources.length > 0);
		if (!identity.store) return;
		const previous = await load(identity);
		const revision = digest(JSON.stringify(sources));
		if (previous?.revision === revision || (!previous && !sources.length)) return;
		const file = identity.store.projectDb + '.guidance.json';
		const temp = file + '.' + randomUUID();
		try {
			await writeFile(temp, JSON.stringify({ revision, updatedAt: new Date().toISOString(), sources }), {
				mode: 0o600,
				flag: 'wx',
			});
			await rename(temp, file);
		} finally {
			await unlink(temp).catch(() => undefined);
		}
	} catch {
		return 'Project memory sync unavailable. Use current project files for planning and review.';
	}
}
