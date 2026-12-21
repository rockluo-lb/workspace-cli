import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		environment: 'node',
		include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
		coverage: {
			provider: 'v8',
			include: ['src/**/*.{ts,tsx}', 'dashboard/src/**/*.{ts,tsx}'],
			exclude: ['**/*.d.ts'],
			reporter: ['text-summary', 'json-summary', 'html'],
		},
	},
});
