import { z } from 'zod';

export const skillName = z
	.string()
	.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
	.max(64);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const content = z
	.string()
	.max(65536)
	.refine((value) => !!value.trim() && !value.includes('\0'));
export const linkParams = z.object({ id: revision, key: revision });
const linkedDirectory = z.object({
	id: revision,
	source: z.string(),
	legacy: z.boolean(),
	items: z.array(z.object({ key: revision, name: z.string(), file: z.string() })),
});
export type LinkedDirectory = z.infer<typeof linkedDirectory>;
export const skillDirectory = z.object({
	directory: z.string(),
	names: z.array(skillName),
	links: z.array(linkedDirectory),
});
export const skillDocument = z.object({ name: skillName, content, revision });
export const skillChange = z.discriminatedUnion('action', [
	z.strictObject({
		action: z.literal('import'),
		source: z
			.string()
			.trim()
			.min(1)
			.max(4096)
			.refine((s) => !/[\0\r\n]/.test(s)),
	}),
	z.strictObject({ action: z.literal('sync'), id: revision }),
	z.strictObject({ action: z.literal('unlink'), id: revision, key: revision.optional() }),
	z.strictObject({ action: z.literal('create'), name: skillName, content }),
	z.strictObject({ action: z.literal('update'), name: skillName, content, revision }),
	z.strictObject({ action: z.literal('delete'), name: skillName, revision }),
]);
export type SkillChange = z.infer<typeof skillChange>;
export type SkillDocument = z.infer<typeof skillDocument>;
