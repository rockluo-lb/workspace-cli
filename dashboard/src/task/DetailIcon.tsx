const icons = {
	folder: 'M3 6h7l2 3h9v11H3z',
	branch: 'M6 3v12m12-6q0 7-9 8 M6 15a3 3 0 1 0 .1 0 M18 3a3 3 0 1 0 .1 0',
	pulse: 'M2 12h5l3-9 4 18 3-9h5',
	todo: 'M3 6l2 2 4-5M12 6h9M3 16l2 2 4-5M12 16h9',
	check: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
	doc: 'M5 3h10l4 4v14H5zM9 11h6m-6 4h5',
	review: 'M3 4h18v13H9l-6 4zM8 9h8m-8 4h5',
	photo: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M15 9h1',
};
export function DetailIcon({ name }: { name: keyof typeof icons }) {
	return (
		<svg
			aria-hidden="true"
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ verticalAlign: 'middle', flexShrink: 0 }}
		>
			<path d={icons[name]} />
		</svg>
	);
}
