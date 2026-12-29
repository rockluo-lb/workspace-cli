import { expect, it, vi } from 'vitest';
import { dashboardServer as setup } from '../helpers/server.js';

const host = '127.0.0.1:8787';
it('serves the shell and bundled assets but requires a live session for data', async () => {
	const { app, session, get, login } = await setup();
	for (const [url, body] of [
		['/', 'shell'],
		['/assets/app.js', 'app'],
	] as const) {
		const response = await app.inject({ url, headers: { host } });
		expect(response.body).toBe(body);
		expect(response.headers['cache-control']).toBe('no-store');
	}
	expect((await app.inject({ url: '/assets/missing.js', headers: { host } })).statusCode).toBe(404);
	expect(session.headers['set-cookie']).toContain('HttpOnly; SameSite=Strict');
	expect((await login()).statusCode).toBe(401);
	expect((await get('/overview', { cookie: '' })).statusCode).toBe(401);
	const rejected: Record<string, string>[] = [
		{ host: 'localhost' },
		{ origin: 'http://example.invalid' },
		{ 'sec-fetch-site': 'cross-site' },
	];
	for (const headers of rejected) expect((await get('/overview', headers)).statusCode).toBe(403);
	const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 24 * 3600000);
	try {
		expect((await get('/overview')).statusCode).toBe(200);
		expect(session.headers['set-cookie']).not.toMatch(/Max-Age|Expires/i);
	} finally {
		now.mockRestore();
	}
});

it('rejects an earlier server cookie on the same port', async () => {
	const first = await setup();
	const next = await setup();
	const cookie = String(first.session.headers['set-cookie']).split(';')[0]!;
	expect((await next.get('/overview', { cookie })).statusCode).toBe(401);
});
