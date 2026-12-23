import Markdown from 'react-markdown';
import { Disclosure } from '../shared/Disclosure';

export function SafeText({ text }: { text: string }) {
	return (
		<Markdown skipHtml disallowedElements={['img', 'a']} unwrapDisallowed>
			{text}
		</Markdown>
	);
}
export function Lines({ title, items }: { title: string; items: string[] }) {
	return items.length ? (
		<>
			<h3>{title}</h3>
			<ul>
				{items.map((item, i) => (
					<li key={i}>{item}</li>
				))}
			</ul>
		</>
	) : null;
}
export function PlanSummary({ text }: { text: string }) {
	if (!text) return null;
	if (text.length <= 120 && !text.includes('\n')) return <p>{text}</p>;
	return (
		<Disclosure title="查看计划摘要">
			<SafeText text={text} />
		</Disclosure>
	);
}
