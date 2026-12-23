import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { api } from './routes/context.js';
const secret = () => randomBytes(32).toString('hex');
export function registerSession(app: FastifyInstance, host: string, port: number) {
	let token = secret();
	const session = secret();
	const cookie = 'vibe_' + port + '=' + session;
	let expires = 0;
	app.addHook('onRequest', async (req, reply) => {
		reply.headers({
			'Cache-Control': 'no-store',
			'Referrer-Policy': 'no-referrer',
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy':
				"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		});
		if (
			req.headers.host !== host ||
			(req.headers.origin !== undefined && req.headers.origin !== 'http://' + host) ||
			['same-site', 'cross-site'].includes(String(req.headers['sec-fetch-site']))
		)
			return reply.code(403).send();
		if (
			req.routeOptions.url?.startsWith(api) &&
			req.routeOptions.url !== api + '/session' &&
			(expires <= Date.now() || !req.headers.cookie?.split(/;\s*/).includes(cookie))
		)
			return reply.code(401).send();
	});
	app.post(api + '/session', async (req, reply) => {
		if (!token || !z.object({ token: z.literal(token) }).safeParse(req.body).success) return reply.code(401).send();
		token = '';
		expires = Date.now() + 3600000;
		return reply
			.header('Set-Cookie', cookie + '; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=3600')
			.code(204)
			.send();
	});
	const csrf = secret();
	app.get(api + '/csrf', async () => ({ csrf }));
	return {
		csrf,
		token,
		expires: () => expires,
		expire() {
			token = '';
			expires = 0;
		},
	};
}
