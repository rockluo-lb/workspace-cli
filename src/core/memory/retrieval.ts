import type { Profile } from '../routing/profile.js';
import { workspaceId } from '../shared/state-paths.js';
import type { BriefRole } from '../shared/types.js';
import { digest, resolveIdentity, type MemoryTarget } from './identity.js';
import { learningIndex, learningItem } from './learning.js';
import { binding } from './palace.js';
import { normalized, unsafeInput } from './policy.js';
import { withRecallSources } from './preferences.js';
import { lessonCandidates, matchingGuidance } from './search-index.js';
import { transaction } from './sqlite.js';
import { records } from './store.js';
import { terms } from './terms.js';

const defaults = { quick: [3, 500], standard: [5, 1500], complex: [8, 3000] } as const;
const policy = 'local-role-v2';
export type RecallInput = {
	role: BriefRole;
	profile?: Profile;
	query: string;
	files: string[];
	task?: string;
	run?: string;
};
type Candidate = {
	id: string;
	version: number;
	scope: string;
	text: string;
	topic: string;
	rank: number;
	proof: number;
	verified: string;
	source: string;
	reason: string;
	strength: number;
};
function limits(profile: Profile) {
	const [items, tokens] = defaults[profile];
	const cap = (name: string, max: number) => {
		const value = Number(process.env[name]);
		return Number.isSafeInteger(value) && value >= 0 ? Math.min(value, max) : max;
	};
	return { items: cap('VIBE_MEMORY_MAX_ITEMS', items), tokens: cap('VIBE_MEMORY_MAX_TOKENS', tokens) };
}
function estimate(value: unknown) {
	const raw = JSON.stringify(value);
	const ascii = raw.replace(/[^\p{ASCII}]/gu, '').length;
	return Math.ceil(ascii / 3) + raw.length - ascii;
}
function budget(
	input: RecallInput,
	candidates: Candidate[],
	omitted: Record<'duplicate' | 'budget' | 'ineligible' | 'unrelated' | 'conflict', number>,
	indexed: boolean
) {
	const max = limits(input.profile ?? 'standard');
	const topics = new Set<string>(),
		texts = new Set<string>();
	let used = 0;
	const ordered = candidates.sort(
		(a, b) =>
			b.strength - a.strength ||
			b.rank - a.rank ||
			b.proof - a.proof ||
			b.verified.localeCompare(a.verified) ||
			a.id.localeCompare(b.id)
	);
	const selected = [];
	for (const candidate of ordered) {
		const { id, scope, version, text, source, reason, topic } = candidate;
		const body = normalized(text);
		if (topics.has(topic) || texts.has(body)) {
			omitted.duplicate++;
			continue;
		}
		const entry = { id, scope, version, text, source, reason, policy };
		const cost = estimate(entry);
		if (selected.length >= max.items || used + cost > max.tokens) {
			omitted.budget++;
			continue;
		}
		topics.add(topic);
		texts.add(body);
		used += cost;
		selected.push(entry);
	}
	return {
		selected,
		summary: {
			policy,
			role: input.role,
			profile: input.profile ?? 'standard',
			indexed,
			max,
			used,
			count: selected.length,
			omitted,
		},
	};
}
function lessonRank(role: BriefRole, kind: string) {
	switch (role) {
		case 'coding':
			return kind === 'decision' || kind === 'files' ? 3 : 1;
		case 'branch-review':
		case 'plan-review':
			return kind === 'finding' ? 3 : 1;
		case 'verify':
			return kind === 'review' ? 3 : kind === 'finding' ? 2 : 1;
		case 'lead':
			return kind === 'decision' ? 3 : 1;
	}
}
function moduleFilter(files: Set<string>, query: string) {
	const folders = new Set([...files].flatMap((file) => file.split('/').slice(0, -1)));
	const scoped = [...files].some((file) =>
		/(?:^|\/)(?:modules|features|src|pages|views?)\/(?!shared\/|common\/|components\/|utils\/|hooks\/|lib\/)[^/]+\//.test(
			file
		)
	);
	return (name?: string) => {
		if (!name || folders.has(name)) return true;
		return (
			!scoped &&
			new RegExp('(?:^|[^a-z0-9_-])' + name.replaceAll('-', '[ -]') + '(?=$|[^a-z0-9_-])', 'u').test(query)
		);
	};
}
export async function recall(target: MemoryTarget, input: RecallInput, check = false) {
	const personal = typeof target !== 'string';
	const root = personal ? target.privateRoot : target;
	if (!personal) {
		const identity = await resolveIdentity(root);
		const state = await binding(identity);
		if (!state || state.mode !== 'active' || state.projectId !== identity.projectId) return;
	}
	return withRecallSources(
		target,
		input.task,
		input.run,
		({ db: project, user, actor, indexed, userIndexed }, view, once) =>
			transaction(project, () => {
				const omitted = { ineligible: 0, unrelated: 0, conflict: 0, budget: 0, duplicate: 0 };
				const candidates: Candidate[] = [];
				const files = new Set(input.files.map((file) => file.replace(/^\.\//, '')));
				const appliesToModule = moduleFilter(files, normalized(input.query));
				const keys = [...new Set([...terms(input.query, 32), ...terms([...files].join(' '), 16)])];
				const matches = (text: string) => {
					const tokens = new Set(terms(text, 256));
					return keys.filter((key) => tokens.has(key));
				};
				function addLessons(db: typeof project, scope: string) {
					const { ids, fts, entities, ineligible, unrelated } = lessonCandidates(
						db,
						db === user ? userIndexed : indexed,
						keys,
						files,
						input.query
					);
					omitted.ineligible += ineligible;
					omitted.unrelated += unrelated;
					if (!ids.length) return;
					const rows = records(db, scope, ids);
					const index = learningIndex(db, ids);
					for (const row of rows) {
						// Suspension, rejection and tracked paths require recorded learning events.
						const history = index.get(row.id);
						const info =
							history || row.knowledge
								? learningItem(root, db, actor, row, history ?? [], check && db === project)
								: undefined;
						const evidence = row.evidence.filter((e) => !input.task || e.jiraKey !== input.task);
						if (
							row.status !== 'approved' ||
							(row.knowledge?.category === '验证' && input.role !== 'verify') ||
							info?.paused ||
							info?.state === 'rejected' ||
							!evidence.length ||
							unsafeInput(row.text, row.id)
						) {
							omitted.ineligible++;
							continue;
						}
						if (!appliesToModule(row.knowledge?.module)) {
							omitted.unrelated++;
							continue;
						}
						const suggestion = evidence.find((e) => e.suggestion)?.suggestion;
						const text = row.knowledge
							? [
									row.knowledge.module,
									row.knowledge.title,
									row.knowledge.scenario,
									info?.text,
									row.knowledge.boundary,
									row.knowledge.verification,
									row.knowledge.published ? row.knowledge.target : undefined,
								]
									.filter(Boolean)
									.join(' · ')
							: row.kind === 'finding'
								? 'Avoid: ' + row.text + (suggestion ? ' — ' + suggestion : '')
								: row.text;
						if (unsafeInput(text)) {
							omitted.ineligible++;
							continue;
						}
						const entity = entities.has(row.id);
						const file = [...files].some(
							(path) =>
								path &&
								(text.includes(path) ||
									history?.some((e) => e.action === 'track-file' && e.source === path))
						);
						const hits = matches(text);
						const full = fts.has(row.id);
						if (!entity && !file && !hits.length && !full) {
							omitted.unrelated++;
							continue;
						}
						const category = row.knowledge?.category;
						const rank =
							(category === '组件' && input.role === 'coding') ||
							(category === '业务' && input.role === 'lead') ||
							(category === '规范' && input.role.endsWith('-review')) ||
							category === '验证'
								? 4
								: lessonRank(input.role, row.kind);
						candidates.push({
							id: row.id,
							scope: row.scope,
							version: 1,
							text,
							topic: digest(normalized(row.knowledge ? text : row.text)),
							rank,
							strength: file ? 100 : entity ? 80 : Math.min(10, hits.length) + (full ? 0.25 : 0),
							reason: [
								file ? 'path' : entity ? 'entity' : 'terms',
								full ? 'fts5' : 'exact',
								row.kind,
								input.role,
							].join('/'),
							proof: new Set(evidence.map((e) => e.jiraKey)).size,
							verified: history?.filter((e) => e.action === 'verified').at(-1)?.time ?? '',
							source: digest(JSON.stringify(evidence)),
						});
					}
				}
				if (!personal) addLessons(project, workspaceId(root));
				addLessons(user, 'global');
				const applies = (p: { role: string }) => p.role === 'all' || p.role === input.role;
				const blocked = new Set(view.pending.filter((p) => p.conflict && applies(p)).map((p) => p.topic));
				const effective = new Set<string>();
				const prefs = [
					...once.map((row) => ({ ...row, scope: 'task' as const })),
					...view.history.filter((row) => row.current && !row.archived),
				];
				const order = { task: 3, project: 2, user: 1 };
				prefs.sort(
					(a, b) =>
						order[b.scope] - order[a.scope] || Number(b.role === input.role) - Number(a.role === input.role)
				);
				for (const p of prefs) {
					if (!applies(p) || effective.has(p.topic)) {
						omitted.ineligible++;
						continue;
					}
					effective.add(p.topic);
					if (blocked.has(p.topic) && p.scope !== 'task') {
						omitted.conflict++;
						continue;
					}
					const text = p.topic + ' = ' + p.value;
					if (unsafeInput(text)) {
						omitted.ineligible++;
						continue;
					}
					const hit = matches(p.topic);
					if (p.scope !== 'task' && !hit.length && !matches(p.value).length) {
						omitted.unrelated++;
						continue;
					}
					candidates.push({
						id: p.id,
						version: p.version,
						text,
						topic: p.topic,
						scope: p.scope,
						source: digest(JSON.stringify(p.sources)),
						reason: [p.scope, p.role, hit.length ? 'topic' : 'value'].join('/'),
						rank: p.role === input.role ? 4 : 2,
						strength: p.scope === 'task' ? 200 : hit.length ? 20 + hit.length : 1,
						proof: new Set(p.sources).size,
						verified: '',
					});
				}
				const selection = budget(input, candidates, omitted, indexed);
				const guidance =
					personal || !selection.summary.max.items || !selection.summary.max.tokens
						? []
						: matchingGuidance(project, indexed, keys).filter(
								(file) => !unsafeInput(file) && !file.startsWith('/') && !file.split('/').includes('..')
							);
				const references: string[] = [];
				for (const file of guidance) {
					const cost = estimate(file);
					if (selection.summary.used + cost > selection.summary.max.tokens) continue;
					references.push(file);
					selection.summary.used += cost;
				}
				return { ...selection, guidance: references };
			})
	);
}
export type Recall = NonNullable<Awaited<ReturnType<typeof recall>>>;
