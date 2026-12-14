import { Box, Text } from 'ink';
import type { Primitive, Tone } from '../types.js';
import { primitiveToString } from '../utils.js';

export function KV({ label, value, color }: { label: string; value: Primitive; color?: Tone }) {
	// A fixed 18-column label gutter keeps the columns aligned; a longer label widens
	// the gutter instead of running into the value with no separating space.
	// flexShrink={0} keeps the gutter at that width when a long value wraps onto a
	// second line; without it each row shrank its own gutter and the values drifted.
	const labelWidth = Math.max(18, label.length + 2);

	return (
		<Box>
			<Box width={labelWidth} flexShrink={0}>
				<Text color="cyan">{label}</Text>
			</Box>
			<Text color={color}>{primitiveToString(value)}</Text>
		</Box>
	);
}

export function Badge({ label, tone }: { label: string; tone: Exclude<Tone, 'gray'> }) {
	return <Text color={tone}>[{label}]</Text>;
}

export function BulletList({
	items,
	color = 'green',
	empty = '- none',
}: {
	items: string[];
	color?: Tone;
	empty?: string;
}) {
	if (items.length === 0) {
		return <Text color="gray">{empty}</Text>;
	}

	return (
		<>
			{items.map((item, index) => (
				<Text key={`${item}-${index}`} color={color}>
					- {item}
				</Text>
			))}
		</>
	);
}
