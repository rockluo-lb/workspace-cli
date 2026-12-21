import { z } from 'zod';

export const devSchema = z.string().regex(/^(infra|business)(:[a-zA-Z0-9_-]{1,48})?$/);
export function devOwner(step: { dev?: string }) {
	return step.dev ?? 'business';
}
export function devLabel(owner: string) {
	const [role, scope] = owner.split(':');
	return (role === 'infra' ? '基建 Dev' : '业务 Dev') + (scope ? ' · ' + scope : '');
}
