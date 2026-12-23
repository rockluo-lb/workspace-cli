import { z } from 'zod';
import { previewSchema, type Publication } from '../../../src/contracts/knowledge';
import { learningSchema } from '../../../src/contracts/learning';
import type { MemoryDecision } from '../../../src/contracts/memory-decision';
import { palaceSchema } from '../../../src/contracts/palace';
import { preferencesSchema } from '../../../src/contracts/preferences';
import { recallResult, type RecallRequest } from '../../../src/contracts/recall';
import { skillDirectory, skillDocument, type SkillChange } from '../../../src/contracts/user-skills';
import { api, request } from './client';
export async function privateMemory() {
	return z
		.object({ workspace: z.literal('user'), review: preferencesSchema, insights: learningSchema })
		.parse(await (await request('/memory?workspace=user')).json());
}
export async function palace(workspace: string | null) {
	return palaceSchema
		.extend({
			projects: z.array(z.object({ id: z.string(), name: z.string() })),
			review: preferencesSchema.optional(),
			insights: learningSchema.optional(),
		})
		.parse(
			await (await request('/memory' + (workspace ? '?workspace=' + encodeURIComponent(workspace) : ''))).json()
		);
}

export async function previewRecall(input: RecallRequest, workspace: string) {
	const response = await fetch(api + '/memory/recall?workspace=' + encodeURIComponent(workspace), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(input),
	});
	if (!response.ok)
		throw Error(response.status === 401 ? '会话已过期，请重新启动工作台。' : '检索失败，请刷新并检查记忆库状态。');
	return recallResult.parse(await response.json());
}

export async function userSkills() {
	return skillDirectory.parse(await (await request('/memory/skills')).json());
}
export async function userSkill(name: string) {
	return skillDocument.parse(await (await request('/memory/skills/' + encodeURIComponent(name))).json());
}
export async function saveSkill(input: SkillChange) {
	return postMemory('skills', input);
}

export function decideMemory(input: MemoryDecision) {
	return postMemory('decisions', input);
}

export async function publishKnowledge(input: Publication) {
	return previewSchema.parse(await postMemory('publication', input));
}
async function postMemory(
	route: 'skills' | 'decisions' | 'publication',
	input: SkillChange | MemoryDecision | Publication
) {
	const { csrf } = await (await request('/csrf')).json();
	const response = await fetch(api + '/memory/' + route, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Vibe-CSRF': csrf },
		body: JSON.stringify(input),
	});
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw Error(body?.error ?? '操作失败，请刷新后重试。');
	}
	if (route === 'publication') return response.json() as Promise<unknown>;
}

export async function linkedSkill(id: string, key: string) {
	return (await request('/memory/skills/links/' + id + '/' + key)).text();
}
