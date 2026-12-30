import type { FastifyInstance } from 'fastify';
import type { dashboardQueries } from '../../application/queries/dashboard.js';
import type * as playground from '../../application/queries/dashboard/playgrounds.js';
export const api = '/api/v1';
export type RouteContext = {
	app: FastifyInstance;
	playground?: typeof playground;
	host: string;
	csrf: string;
	project(): { root: string; queries: Awaited<ReturnType<typeof dashboardQueries>> };
};
