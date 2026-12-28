import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { hostToolSchema } from '../../contracts/host-usage.js';
import { hash } from '../portable/artifacts.js';
import { AppError } from '../shared/errors.js';
import { writeJsonAtomic } from '../shared/fs-utils.js';
import type { ProgressState } from '../shared/types.js';

const name = hostToolSchema.shape.name;

const hostName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/);
export function currentHost(explicit?: string) {
	const value =
		explicit ??
		process.env.VIBE_HOST ??
		(process.env.CURSOR_AGENT
			? 'cursor'
			: process.env.CLAUDE_CODE_SESSION_ID
				? 'claude'
				: process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID
					? 'codex'
					: undefined);
	return hostName.safeParse(value).data?.toLowerCase();
}
const schema = z.strictObject({
	runId: z.string(),
	hosts: z.array(hostName).optional(),
	cursor: z.object({ ino: z.number(), offset: z.number().int().nonnegative() }).optional(),
	seen: z.array(z.string()),
	items: z.array(hostToolSchema),
});
type Usage = z.infer<typeof schema>;
type Tool = { kind: z.infer<typeof hostToolSchema>['kind']; name: string };

export async function readUsage(dir: string, runId: string) {
	const raw = await readFile(path.join(dir, 'host-usage.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	const data: Usage = raw ? schema.parse(JSON.parse(raw)) : { runId, seen: [], items: [] };
	if (data.runId !== runId) throw new Error('Usage belongs to a different run');
	return data;
}

export async function recordHost(dir: string, runId: string, host: string) {
	const usage = await readUsage(dir, runId);
	if (usage.hosts?.includes(host)) return;
	await writeJsonAtomic(path.join(dir, 'host-usage.json'), { ...usage, hosts: [...(usage.hosts ?? []), host] });
}
function add(data: Usage, tool: Tool, source: 'claude' | 'host') {
	const current = data.items.find(
		(item) => item.source === source && item.kind === tool.kind && item.name === tool.name
	);
	if (current) current.count++;
	else data.items.push({ ...tool, source, count: 1 });
}

// The host reports names only. An event ID identifies a retry of the same batch.
export async function reportUsage(dir: string, runId: string, event: string, tools: Tool[]) {
	if (!event.trim() || !tools.length || tools.some((t) => !name.safeParse(t.name).success))
		throw new AppError(
			'PLAN_INVALID',
			'Supply an event ID and tool identifiers only. Do not include paths, arguments or output.'
		);
	const data = await readUsage(dir, runId);
	const id = hash('host:' + event);
	if (!data.seen.includes(id)) {
		data.seen.push(id);
		for (const tool of tools) add(data, tool, 'host');
		await writeJsonAtomic(path.join(dir, 'host-usage.json'), data);
	}
	return data.items;
}

const assistant = z.object({
	type: z.literal('assistant'),
	sessionId: z.string(),
	timestamp: z.iso.datetime(),
	isSidechain: z.boolean().optional(),
	message: z.object({ content: z.array(z.unknown()) }),
});
const call = z.object({ type: z.literal('tool_use'), id: z.string(), name, input: z.unknown() });
export function identifyTool(block: Pick<z.infer<typeof call>, 'name' | 'input'>): Tool | undefined {
	if (block.name === 'Skill') {
		const skill = z.object({ skill: name }).safeParse(block.input);
		if (skill.success) return { kind: 'skill', name: skill.data.skill };
		return;
	}
	return { kind: block.name.startsWith('mcp__') ? 'mcp' : 'tool', name: block.name };
}

export async function syncClaude(dir: string, p: ProgressState) {
	const session = process.env.CLAUDE_CODE_SESSION_ID;
	const since = p.statusHistory?.[0]?.at;
	if (
		!session ||
		!p.runId ||
		!since ||
		!p.targetRoot ||
		session !== p.portable?.leadSessionId ||
		!z.uuid().safeParse(session).success ||
		process.env.VIBE_CLAUDE_USAGE === '0'
	)
		return;
	const project = p.targetRoot.replace(/[^a-zA-Z0-9]/g, '-');
	const file = path.join(
		process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
		'projects',
		project,
		session + '.jsonl'
	);
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await handle.stat();
		if (!stat.isFile() || !stat.size) return;
		const data = await readUsage(dir, p.runId);
		const seen = new Set(data.seen);
		const start = data.cursor?.ino === stat.ino && data.cursor.offset <= stat.size ? data.cursor.offset : 0;
		if (start === stat.size) return data.items;
		const last = Buffer.alloc(1);
		await handle.read(last, 0, 1, stat.size - 1);

		// Only read the main session file. Never retain arguments, output or conversation text.
		for await (const line of handle.readLines({ start, end: stat.size - 1 })) {
			if (!line.includes('"tool_use"') || !line.includes('"assistant"')) continue;
			let obj: unknown;
			try {
				obj = JSON.parse(line);
			} catch {
				continue;
			}
			const parsed = assistant.safeParse(obj);
			if (
				!parsed.success ||
				parsed.data.isSidechain ||
				parsed.data.sessionId !== session ||
				Date.parse(parsed.data.timestamp) < Date.parse(since)
			)
				continue;
			for (const raw of parsed.data.message.content) {
				const b = call.safeParse(raw);
				if (!b.success) continue;
				const id = hash('claude:' + b.data.id);
				if (seen.has(id)) continue;
				const tool = identifyTool(b.data);
				if (!tool) continue;
				seen.add(id);
				add(data, tool, 'claude');
			}
		}
		if (last[0] === 10) data.cursor = { ino: stat.ino, offset: stat.size };
		if (seen.size !== data.seen.length || last[0] === 10)
			await writeJsonAtomic(path.join(dir, 'host-usage.json'), { ...data, seen: [...seen] });
		return data.items;
	} finally {
		await handle.close();
	}
}
