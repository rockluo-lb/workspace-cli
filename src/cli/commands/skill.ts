import type { Command } from 'commander';
import process from 'node:process';
import { loadSkillText } from '../skill-text.js';

export function registerSkillCommand(program: Command): void {
	program
		.command('skill')
		.description('Print the full Vibe workflow guide for AI agents')
		.option('--stage <name>', 'Read one optional workflow reference')
		.action(async ({ stage }: { stage?: string }) => {
			const skill = await loadSkillText(stage);
			process.stdout.write(skill.endsWith('\n') ? skill : `${skill}\n`);
		});
}
