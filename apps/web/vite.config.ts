import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

// Die Versionskennung muss deterministisch sein (z. B. Commit). Ohne Vorgabe nimmt SvelteKit
// einen Zeitstempel des Builds, womit jeder Build als neue Version gilt (so testet T-003 den Update-Ablauf).
const versionName = process.env.APP_VERSION?.trim() || process.env.GITHUB_SHA?.slice(0, 12);

export default defineConfig({
	plugins: [
		sveltekit({
			// Reiner Client-Modus: alle Routen laufen über die Fallback-Seite (D-03).
			adapter: adapter({ fallback: '200.html', strict: true }),
			version: versionName ? { name: versionName } : {}
		})
	],
	test: {
		include: ['src/**/*.{test,spec}.ts'],
		environment: 'node'
	}
});
