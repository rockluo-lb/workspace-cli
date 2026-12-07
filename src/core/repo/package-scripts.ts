import fs from 'fs-extra';
import path from 'node:path';

const SCRIPT_COMMAND = /^(?:pnpm|npm|yarn)\s+(?:run\s+)?([^\s-]\S*)/;
const PACKAGE_MANAGER_COMMANDS = new Set(['exec', 'dlx', 'x', 'install', 'add', 'remove']);

export async function findMissingScripts(rootDir: string, commands: string[]): Promise<string[]> {
	const packageJsonPath = path.join(rootDir, 'package.json');
	if (!(await fs.pathExists(packageJsonPath))) {
		return [];
	}
	const packageJson = (await fs.readJson(packageJsonPath)) as { scripts?: Record<string, string> };
	const scripts = new Set(Object.keys(packageJson.scripts ?? {}));
	const missing: string[] = [];
	for (const command of commands) {
		const name = SCRIPT_COMMAND.exec(command.trim())?.[1];
		if (!name || scripts.has(name) || PACKAGE_MANAGER_COMMANDS.has(name)) {
			continue;
		}
		if (await fs.pathExists(path.join(rootDir, 'node_modules', '.bin', name))) {
			continue;
		}
		missing.push(command);
	}
	return missing;
}
