import type { RoleResult } from '../contracts/role-result-schema.js';

type Review = Extract<RoleResult, { role: 'plan-review' | 'branch-review' }>;
type Round = Pick<Review, 'attemptId' | 'findings' | 'resolvedFindingIds'> & { previous?: string };
type Entry = {
	finding: Review['findings'][number];
	key: string;
	rounds: number[];
	resolvedIn?: number;
};

// Input is one task run and review role, oldest first. IDs are reusable after closure.
export function reviewHistory(receipts: Round[]) {
	const entries: Entry[] = [];
	let prior = new Map<string, Entry>();
	receipts.forEach((receipt, index) => {
		if (receipt.previous && receipt.previous !== receipts[index - 1]?.attemptId) prior.clear();
		const current = new Map<string, Entry>();
		receipt.findings.forEach((finding, position) => {
			const item = finding.id ? prior.get(finding.id) : undefined;
			const entry: Entry = item ?? { finding, key: receipt.attemptId + '-' + position, rounds: [] };
			if (!item) entries.push(entry);
			entry.finding = finding;
			entry.rounds.push(index + 1);
			if (finding.id) current.set(finding.id, entry);
		});
		for (const id of receipt.resolvedFindingIds ?? []) {
			const item = prior.get(id);
			if (item && !current.has(id)) item.resolvedIn = index + 1;
		}
		prior = current;
	});
	return entries;
}
