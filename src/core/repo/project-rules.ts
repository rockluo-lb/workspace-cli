import fs from 'fs-extra';
import path from 'node:path';
import { projectSkillProfile } from '../definitions/project-skills.js';

export interface ProjectRule {
	file: string;
	description?: string;
	globs?: string[];
	always?: boolean;
	manualOnly?: boolean;
	content: string;
}

export interface ProjectRules {
	applied: ProjectRule[];
	onDemand: ProjectRule[];
	agentsMd?: string;
	skills?: ProjectRule[];
	declared?: boolean;
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
	if (!match) {
		return { meta: {}, body: raw };
	}
	const meta: Record<string, string> = {};
	let key = '';
	for (const line of (match[1] ?? '').split(/\r?\n/)) {
		if (/^\s+-\s+/.test(line) && ['paths', 'globs'].includes(key)) {
			meta[key] = [meta[key], line.trim().slice(2)].filter(Boolean).join(',');
			continue;
		}
		const separator = line.indexOf(':');
		if (separator > 0) {
			key = line.slice(0, separator).trim();
			meta[key] = line.slice(separator + 1).trim();
		}
	}
	return { meta, body: raw.slice(match[0].length) };
}

function parseGlobs(value: string | undefined): string[] {
	if (!value) {
		return [];
	}
	return value
		.replace(/^\[|\]$/g, '')
		.split(/,(?![^{}]*\})/)
		.map((glob) => glob.trim().replace(/^['"]|['"]$/g, ''))
		.filter((glob) => glob.length > 0);
}

function matchesAny(files: string[], globs: string[]): boolean {
	return files.some((file) => globs.some((glob) => path.matchesGlob(file, glob)));
}

// Resolve aliases once and never follow project links into the user's global skills.
async function projectPath(root: string, relative: string) {
	try {
		const resolved = await fs.realpath(path.resolve(root, relative));
		const file = path.relative(root, resolved);
		if (
			!file ||
			file === '..' ||
			file.startsWith('..' + path.sep) ||
			path.isAbsolute(file) ||
			file.split(path.sep).includes('.git')
		)
			return;
		return resolved;
	} catch (error) {
		if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
		throw error;
	}
}

async function children(root: string, dir: string) {
	const resolved = await projectPath(root, dir);
	if (!resolved || !(await fs.stat(resolved)).isDirectory()) return [];
	return (await fs.readdir(resolved, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
}

async function rulePaths(root: string, dir: string): Promise<string[]> {
	const files: string[] = [];
	for (const entry of await children(root, dir)) {
		const file = dir + '/' + entry.name;
		if (entry.isDirectory() && entry.name !== 'personal') files.push(...(await rulePaths(root, file)));
		else if (/\.(mdc|md)$/.test(entry.name)) files.push(file);
	}
	return files;
}

export async function loadProjectRules(rootDir: string, files: string[]): Promise<ProjectRules> {
	const root = await fs.realpath(rootDir);
	const seen = new Set<string>();
	async function read(file: string) {
		const resolved = await projectPath(root, file);
		if (!resolved || seen.has(resolved)) return;
		const stat = await fs.stat(resolved);
		if (!stat.isFile() || (file.endsWith('/SKILL.md') && stat.size > 1024 * 1024)) return;
		seen.add(resolved);
		return (await fs.readFile(resolved, 'utf8')).trim();
	}
	const agentsMd = await read('AGENTS.md');
	const applied: ProjectRule[] = [],
		onDemand: ProjectRule[] = [],
		skills: ProjectRule[] = [];
	const normalized = files.map((f) => f.replace(/\\/g, '/'));
	const paths = [
		'CLAUDE.md',
		'.github/copilot-instructions.md',
		...(await rulePaths(root, '.cursor/rules')),
		...(await rulePaths(root, '.claude/rules')),
	];
	for (const file of paths) {
		const raw = await read(file);
		if (!raw) continue;
		const { meta, body } = parseFrontmatter(raw);
		const globs = parseGlobs(meta.globs ?? meta.paths);
		const mandatory =
			meta.alwaysApply === 'true' ||
			matchesAny(normalized, globs) ||
			(!file.startsWith('.cursor/') && !globs.length && meta.alwaysApply !== 'false');
		(mandatory ? applied : onDemand).push({
			file,
			description: meta.description,
			content: body.trim(),
			...(globs.length && { globs }),
			...(meta.alwaysApply && { always: meta.alwaysApply === 'true' }),
		});
	}
	// An explicit manifest owns role selection. Its skills are supplied by pinned task definitions.
	const manifest = await read('vibe.skills.json');
	const candidates: string[] = [];
	if (manifest) candidates.push(...projectSkillProfile.parse(JSON.parse(manifest)).skills.map((s) => s.path));
	else
		for (const dir of ['.cursor/skills', '.agents/skills', '.claude/skills', '.codex/skills', '.github/skills']) {
			for (const entry of await children(root, dir))
				if (entry.isDirectory() || entry.isSymbolicLink())
					candidates.push(dir + '/' + entry.name + '/SKILL.md');
		}
	for (const file of candidates) {
		const content = await read(file);
		if (!content) continue;
		const { meta } = parseFrontmatter(content);
		skills.push({
			file,
			description: meta.description,
			content,
			...(meta['disable-model-invocation'] === 'true' && { manualOnly: true }),
		});
	}
	return { agentsMd, applied, onDemand, ...(skills.length && { skills }), ...(manifest && { declared: true }) };
}

export function guidanceIndex(rules: ProjectRules) {
	const describe = (rule: ProjectRule) =>
		[rule.file, rule.globs?.join(', '), rule.description?.slice(0, 120)].filter(Boolean).join(' | ');
	const required = [...(rules.agentsMd ? ['AGENTS.md'] : []), ...rules.applied.map((r) => r.file)];
	const optional = rules.onDemand.map(describe);
	const skills = rules.declared ? [] : (rules.skills?.filter((s) => !s.manualOnly).map(describe) ?? []);
	if (!required.length && !optional.length && !skills.length) return;
	return [
		'Read mandatory project rules and open matching references from the project root before planning or reviewing. Skill entries describe available references only. Do not invoke workflows or run commands from the index.',
		'Before adding a TODO, check the requirement, applicable project convention and existing implementation. Apply documented defaults directly. Cite the source in your reasoning for unresolved gaps. Preserve explicit conflicts and genuinely missing designs.',
		...required.map((r) => 'Required: ' + r),
		...optional.map((r) => 'Rule: ' + r),
		...skills.map((s) => 'Skill: ' + s),
	].join('\n');
}
