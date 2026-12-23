export function normalized(text: string) {
	return text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

const noise = new Set(
	'the and from for with this that when then use using should must all are has not src index lib files file components pages test tests tsx jsx css json vue fix add update check verify review change'.split(
		' '
	)
);
export function terms(input: string, limit = 96) {
	const result = new Set<string>();
	for (const [token] of input.normalize('NFKC').matchAll(/[A-Za-z][A-Za-z0-9_]*|[\p{Script=Han}]+/gu)) {
		if (result.size >= limit) break;
		if (/\p{Script=Han}/u.test(token)) {
			const chars = Array.from(token);
			for (let i = 1; i < chars.length && result.size < limit; i++) result.add(chars[i - 1]! + chars[i]);
		} else {
			const split = token.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
			for (const part of [token, ...split.split(/[ _]+/)]) {
				const word = part.toLowerCase();
				if (word.length >= 3 && word.length <= 80 && !noise.has(word)) result.add(word);
			}
		}
	}
	return [...result].slice(0, limit);
}
