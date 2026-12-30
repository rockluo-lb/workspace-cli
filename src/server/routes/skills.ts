import { linkParams, skillChange, skillName } from '../../contracts/user-skills.js';
import { changeSkill, listSkills, readLinkedSkill, readSkill, SkillConflict } from '../../core/memory/user-skills.js';
import { api, type RouteContext } from './context.js';
export function registerSkillsRoutes({ app, project, csrf, host }: RouteContext) {
	const skills = api + '/memory/skills';
	app.get(skills, () => listSkills(project().root));
	app.get(skills + '/links/:id/:key', async (req, reply) => {
		const parsed = linkParams.safeParse(req.params);
		if (!parsed.success) return reply.code(400).send();
		return reply
			.type('text/plain; charset=utf-8')
			.send(await readLinkedSkill(project().root, parsed.data.id, parsed.data.key));
	});
	app.get<{ Params: { name: string } }>(skills + '/:name', async (req, reply) => {
		const name = skillName.safeParse(req.params.name);
		if (!name.success) return reply.code(400).send();
		return readSkill(project().root, name.data);
	});
	app.post(skills, { bodyLimit: 512 * 1024 }, async (req, reply) => {
		if (
			Object.hasOwn(req.query as object, 'workspace') ||
			req.headers.origin !== 'http://' + host ||
			req.headers['x-vibe-csrf'] !== csrf
		)
			return reply.code(403).send();
		const input = skillChange.safeParse(req.body);
		if (!input.success) return reply.code(400).send({ error: '请检查名称和内容格式。' });
		try {
			await changeSkill(project().root, input.data);
			return reply.code(204).send();
		} catch (error) {
			if (error instanceof SkillConflict) return reply.code(409).send({ error: error.message });
			throw error;
		}
	});
}
