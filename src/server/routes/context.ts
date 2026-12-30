import type { FastifyInstance } from 'fastify';
import type { dashboardQueries } from '../../application/queries/dashboard.js';
import type * as playground from '../../application/queries/dashboard/playgrounds.js';
export const api = '/api/v1';
export type RouteContext = {
	app: FastifyInstance;
	playground?: typeof playground;
	root: string;
	host: string;
	csrf: string;
	queries: Awaited<ReturnType<typeof dashboardQueries>>;
};
