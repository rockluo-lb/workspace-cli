import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
	root: import.meta.dirname,
	build: {
		outDir: path.resolve(import.meta.dirname, '../dist/dashboard'),
		emptyOutDir: true,
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [{ name: 'react', test: /\/node_modules\/(?:react|react-dom|scheduler)\// }],
				},
			},
			onwarn(warning, warn) {
				if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client')) return;
				warn(warning);
			},
		},
	},
	server: {
		host: '127.0.0.1',
		port: 5173,
		strictPort: true,
		proxy: {
			'/api/v1': {
				target: 'http://127.0.0.1:8787',
				changeOrigin: true,
				configure(proxy) {
					proxy.on('proxyReq', (outgoing, req) => {
						if (req.headers.origin === 'http://127.0.0.1:5173')
							outgoing.setHeader('origin', 'http://127.0.0.1:8787');
					});
				},
			},
		},
	},
});
