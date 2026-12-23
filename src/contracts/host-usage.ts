import { z } from 'zod';

export const hostToolSchema = z.strictObject({
	kind: z.enum(['skill', 'mcp', 'tool']),
	name: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,159}$/),
	source: z.enum(['claude', 'host']),
	count: z.number().int().positive(),
});
