import fs from 'fs-extra';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { roleSchema, type WorkflowRole } from '../contracts/brief-schema.js';
import { AppError } from '../shared/errors.js';

const defaultWorkflow = 'workflows/dual-loop/workflow.json';
const id = z.string().regex(/^[a-z][a-z0-9-]*$/);
const documentPath = z.string().regex(/^[a-zA-Z0-9-]+(?:\/[a-zA-Z0-9-]+)*\/[a-zA-Z0-9.-]+\.md$/);
const teamRole = z.enum(['lead', 'coding', 'reviewer', 'verify']);
const stage = <T extends z.infer<typeof teamRole>>(role: T) =>
	z.strictObject({ role: z.literal(role), skills: z.array(id) });
const workflowSchema = z.strictObject({
	id,
	version: z.string(),
	guide: id,
	document: documentPath,
	team: id,
	skillReferences: z.record(id, z.array(documentPath).min(1)).default({}),
	optionalSkills: z
		.record(
			id,
			z.strictObject({ roles: z.array(roleSchema).min(1), references: z.array(documentPath).default([]) })
		)
		.default({}),
	stages: z.strictObject({
		'lead': stage('lead'),
		'coding': stage('coding'),
		'plan-review': stage('reviewer'),
		'branch-review': stage('reviewer'),
		'verify': stage('verify'),
	}),
});
const teamSchema = z.strictObject({
	id,
	version: z.string(),
	contract: documentPath,
	roles: z.array(teamRole),
});

interface DefinitionText {
	reference: string;
	content: string;
}

interface SkillText extends DefinitionText {
	id: string;
	roles: WorkflowRole[];
	optionalReferences?: DefinitionText[];
}

export async function definitionsRoot() {
	const here = path.dirname(fileURLToPath(import.meta.url));
	const candidates = ['../../..', '../../../..'].map((relative) => path.resolve(here, relative, 'definitions'));
	const exists = await Promise.all(
		candidates.map((candidate) => fs.pathExists(path.join(candidate, defaultWorkflow)))
	);
	const root = candidates.find((_, index) => exists[index]);
	if (!root) throw new AppError('CAPABILITY_UNAVAILABLE', 'The packaged Vibe workflow definitions are missing');

	return root;
}
export async function resolveDefinitions(enabledSkills: readonly string[] = []) {
	const root = await definitionsRoot();
	const read = async (relative: string): Promise<DefinitionText> => ({
		reference: `definitions/${relative}`,
		content: await fs.readFile(path.join(root, relative), 'utf8'),
	});

	const workflowManifest = await read(defaultWorkflow);
	const workflow = workflowSchema.parse(JSON.parse(workflowManifest.content));
	for (const skillId of enabledSkills) {
		if (!Object.hasOwn(workflow.optionalSkills, skillId))
			throw new Error(
				`Unknown optional skill "${skillId}". Available skills: ${Object.keys(workflow.optionalSkills).join(', ')}`
			);
	}
	const teamManifest = await read(`teams/${workflow.team}/team.json`);
	const team = teamSchema.parse(JSON.parse(teamManifest.content));
	if (
		workflow.id !== 'dual-loop' ||
		team.id !== workflow.team ||
		Object.values(workflow.stages).some(({ role }) => !team.roles.includes(role))
	)
		throw new Error('The workflow stages must name roles in the selected team');
	if (!workflow.stages.lead.skills.includes(workflow.guide))
		throw new Error('The selected workflow guide must be a lead skill');

	const roles = roleSchema.options;
	const enabled = new Set(enabledSkills);
	const skillIds = [...new Set([...roles.flatMap((role) => workflow.stages[role].skills), ...enabled])];
	const skills: SkillText[] = await Promise.all(
		skillIds.map(async (skillId) => {
			const optional = enabled.has(skillId) ? workflow.optionalSkills[skillId] : undefined;
			const references = optional?.references ?? workflow.skillReferences[skillId];
			return {
				...(await read(`skills/${skillId}/SKILL.md`)),
				id: skillId,
				roles: roles.filter(
					(role) => workflow.stages[role].skills.includes(skillId) || optional?.roles.includes(role)
				),
				...(references && {
					optionalReferences: await Promise.all(references.map((file) => read(`skills/${skillId}/${file}`))),
				}),
			};
		})
	);
	const [workflowDocument, teamContract] = await Promise.all([read(workflow.document), read(team.contract)]);
	return {
		manifests: [workflowManifest, teamManifest],
		workflowDocument,
		teamContract,
		skills,
		guide: skills.find((skill) => skill.id === workflow.guide)!,
	};
}
