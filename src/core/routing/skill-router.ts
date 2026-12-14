import { z } from 'zod';
import { profileSchema, type Classification, type Signal } from './profile.js';

const signalFields = {
	uiChange: z.boolean(),
	sharedComponent: z.boolean(),
	apiContractChange: z.boolean(),
	crossRepository: z.boolean(),
	dataMutation: z.boolean(),
	permissionChange: z.boolean(),
} satisfies Record<Signal, z.ZodBoolean>;

export const skillCondition = z.strictObject({ ...signalFields, profile: profileSchema }).partial();

export function matchesSkill(when?: z.infer<typeof skillCondition>, classification?: Classification) {
	if (!when) return true;
	if (!classification) return false;
	const { profile, ...flags } = when;
	return (
		(!profile || profile === classification.profile) &&
		Object.entries(flags).every(([key, value]) => classification.signals.includes(key as Signal) === value)
	);
}
