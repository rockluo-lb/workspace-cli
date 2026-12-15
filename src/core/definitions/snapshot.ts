import fs from 'fs-extra';
import path from 'node:path';
import { roleSchema, type WorkflowRole } from '../contracts/brief-schema.js';
import { sharedSource, writeOnce } from '../portable/artifacts.js';
import type { Classification } from '../routing/profile.js';
import type { PortableDefinitions, StartTaskOptions } from '../shared/types.js';
import { snapshotProjectSkills } from './project-skills.js';
import { resolveDefinitions } from './resolver.js';
import { retainSkillBundle } from './skill-bundle.js';

export async function snapshotDefinitions(
	root: string,
	taskDir: string,
	runId: string,
	options?: StartTaskOptions,
	resolved?: Awaited<ReturnType<typeof resolveDefinitions>>,
	classification?: Classification
): Promise<PortableDefinitions> {
	const { manifests, workflowDocument, teamContract, skills } =
		resolved ?? (await resolveDefinitions(options?.enabledSkills));
	const history = path.join(taskDir, 'history', runId);
	const archive = ({ reference, content }: { reference: string; content: string }) =>
		sharedSource(history, reference, content);
	const project = await snapshotProjectSkills(root, history, options, classification);
	const bundledFile = ({ reference, content }: { reference: string; content: string }) => ({
		reference,
		bytes: Buffer.from(content),
	});
	const packaged = await Promise.all(
		skills.map(async (skill) => {
			if (!skill.optionalReferences) return { ...(await archive(skill)), roles: skill.roles };
			const pinned = await retainSkillBundle(
				path.join(history, 'packaged-skills'),
				bundledFile(skill),
				skill.optionalReferences.map(bundledFile)
			);
			return { ...pinned, id: skill.id, roles: skill.roles };
		})
	);

	async function external(files: string[] | undefined, roles: readonly WorkflowRole[]) {
		return Promise.all(
			[...new Set(files)].map(async (reference) => {
				if (!path.isAbsolute(reference)) throw new Error('Portable skill files must use absolute paths');
				const content = await fs.readFile(reference, 'utf8');
				return { ...(await archive({ reference, content })), roles: [...roles] };
			})
		);
	}

	const pinned: PortableDefinitions = {
		...(classification && { classification }),
		manifests: [...(await Promise.all(manifests.map(archive))), ...(project.manifest ? [project.manifest] : [])],
		documents: [{ ...(await archive(workflowDocument)), requiredFor: ['lead'] }, await archive(teamContract)],
		skills: [
			...packaged,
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
