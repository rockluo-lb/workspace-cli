import { useState, type ReactNode } from 'react';
import s from './style.module.css';

export function Disclosure({ title, children }: { title: ReactNode; children: ReactNode }) {
	// Defer Markdown and forms until opened. Keep drafts intact when folded again.
	const [visited, setVisited] = useState(false);
	return (
		<details
			className={s.disclosure}
			onToggle={(event) => {
				if (event.currentTarget.open) setVisited(true);
			}}
		>
			<summary>{title}</summary>
			{visited && <div>{children}</div>}
		</details>
	);
}
