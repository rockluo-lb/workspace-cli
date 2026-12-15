import { createApp } from '../core/create-app.js';
import type { StateBaseInit } from '../core/shared/state-paths.js';
import { renderValueScreen } from './render.js';

export type QueryContext = Omit<AppContext, 'stateBase'>;
export type AppContext = Awaited<ReturnType<typeof createApp>>;

export function createAppLoader(rootDir: string) {
	let cached: Promise<AppContext> | null = null;
	return async (stateBase?: StateBaseInit): Promise<AppContext> => {
		cached ??= createApp(rootDir, stateBase);
		return cached;
	};
}

export function printValue(title: string, value: unknown): void {
	process.stdout.write(renderValueScreen(title, value));
}
