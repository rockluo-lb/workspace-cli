import { workspaceId } from '../shared/state-paths.js';
import type { LessonRecord } from '../shared/types.js';
import { digest } from './identity.js';
import { mergeLessons, type LessonCandidate } from './lessons.js';
import { audit, persist, type Library } from './store.js';

export function normalized(text: string) {
	return text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

// Drop the entire candidate when we cannot safely separate the secret from its context.
const unsafe = [
	/(?:authorization|bearer|password|passwd|secret|api[-_ ]?key|access[-_ ]?key|token|cookie|密钥|密码|令牌)["']*\s*(?:[:=]|\s+\S)/iu,
	/-----begin .*private key|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA)[\w-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+/iu,
	/\S+@\S+\.\S+|:\/\/[^/\s]+@|(?:\+?\d[ -]?){11,16}\b/u,
	/(?:ignore|disregard|override).{0,60}(?:instruction|system|previous|prompt)|(?:忽略|无视|覆盖).{0,30}(?:指令|规则|提示)|<\/?(?:system|assistant|tool)>|(?:^|\s)(?:system|developer)\s*:/iu,
	/(?:^|\s)(?:curl|wget|sudo|rm -rf|powershell)\s|\$\(|\p{Cc}|[\u202a-\u202e\u2066-\u2069]/iu,
];
export function unsafeInput(...fields: string[]) {
	return fields.some((field) => field.length > 2000 || unsafe.some((pattern) => pattern.test(normalized(field))));
}

export function ingest(
	root: string,
	key: string,
	candidates: LessonCandidate[],
	rows: LessonRecord[],
	target?: { lib: Library; actor: string }
) {
	const outcomes = { ACCEPT: 0, MERGE: 0, DEFER: 0, DROP: 0 };
	const scope = workspaceId(root);
	let lessons = rows;
	for (const candidate of candidates) {
		const { text, source, suggestion = '' } = candidate;
		const reason =
			candidate.scope !== scope
				? 'scope'
				: !text.trim()
					? 'empty'
					: unsafeInput(key, text, suggestion, source)
						? 'unsafe'
						: !source.trim()
							? 'missing-source'
							: undefined;
		if (reason) {
			const outcome = reason === 'missing-source' ? 'DEFER' : 'DROP';
			outcomes[outcome]++;
			if (target) audit(target.lib.db, target.actor, outcome + ':' + reason, digest(key), null, null);
			continue;
		}
		const next = mergeLessons(lessons, key, [candidate], !!target);
		if (!next.created && !next.merged) {
			outcomes.DROP++;
			if (target) audit(target.lib.db, target.actor, 'DROP:duplicate-or-rejected', digest(key), null, null);
			continue;
		}
		outcomes[next.created ? 'ACCEPT' : 'MERGE']++;
		if (target) {
			const updated = next.lessons.find((row, i) => row.evidence.length !== lessons[i]?.evidence.length);
			if (updated) persist(target.lib, target.actor, updated);
		}
		lessons = next.lessons;
	}
	if (!target && lessons !== rows) rows.splice(0, rows.length, ...lessons);
	return { lessons, created: outcomes.ACCEPT, merged: outcomes.MERGE, outcomes };
}
