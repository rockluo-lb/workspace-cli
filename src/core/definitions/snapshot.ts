import fs from 'fs-extra';
import path from 'node:path';
import { roleSchema, type WorkflowRole } from '../contracts/brief-schema.js';
import { sharedSource, writeOnce } from '../portable/artifacts.js';
import type { PortableDefinitions, StartTaskOptions } from '../shared/types.js';
import { snapshotProjectSkills } from './project-skills.js';
import { resolveDefinitions } from './resolver.js';

export async function snapshotDefinitions(
	root: string,
	taskDir: string,
	runId: string,
	options?: StartTaskOptions
): Promise<PortableDefinitions> {
	const { manifests, workflowDocument, teamContract, skills } = await resolveDefinitions();
	const history = path.join(taskDir, 'history', runId);
	const archive = ({ reference, content }: { reference: string; content: string }) =>
		sharedSource(history, reference, content);
	const project = await snapshotProjectSkills(root, history, options);

	async function external(files: string[] | undefined, roles: readonly WorkflowRole[]) {
		return Promise.all(
			[...new Set(files)].map(async (reference) => {
				if (!path.isAbsolute(reference)) throw new Error('Portable skill files must use absolute paths');
				const content = await fs.readFile(reference, 'utf8');
				return { ...(await archive({ reference, content })), roles: [...roles] };
			})
		);
	}

	const pinned = {
		manifests: [...(await Promise.all(manifests.map(archive))), ...(project.manifest ? [project.manifest] : [])],
		documents: await Promise.all([workflowDocument, teamContract].map(archive)),
		skills: [
			...(await Promise.all(skills.map(async (skill) => ({ ...(await archive(skill)), roles: skill.roles })))),
			...(await external(
				options?.skillFiles?.filter((file) => !options.verifySkillFiles?.includes(file)),
				roleSchema.options
			)),
			...(await external(options?.verifySkillFiles, ['verify'])),
			...project.skills,
		],
	};
	await writeOnce(path.join(history, 'definitions.json'), pinned);
	return pinned;
}
