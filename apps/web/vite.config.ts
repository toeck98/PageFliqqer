import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

// Die Versionskennung muss deterministisch sein (z. B. Commit). Ohne Vorgabe nimmt SvelteKit
// einen Zeitstempel des Builds, womit jeder Build als neue Version gilt (so testet T-003 den Update-Ablauf).
const versionName = process.env.APP_VERSION?.trim() || process.env.GITHUB_SHA?.slice(0, 12);

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			// Reiner Client-Modus: alle Routen laufen über die Fallback-Seite (D-03).
			adapter: adapter({ fallback: '200.html', strict: true }),
			// pollInterval: $app/state `updated` fragt /_app/version.json regelmäßig ab (Update-Hinweis, T-102).
			version: { ...(versionName ? { name: versionName } : {}), pollInterval: 5 * 60_000 },
			// CSP (T-103): SvelteKit schreibt ein Inline-Startskript in die Fallback-Seite und lässt es über
			// ein <meta>-Tag per Hash zu. Dort stehen nur die Direktiven, die in einem Meta-Tag wirken;
			// die übrigen (insbesondere frame-ancestors) setzt Caddy (deploy/docker/Caddyfile).
			csp: {
				mode: 'hash',
				directives: {
					'script-src': ['self'],
					'object-src': ['none'],
					'base-uri': ['self']
				}
			}
		}),
		// Oberflächentexte (T-101): kompiliert messages/{de,en}.json nach src/lib/paraglide (nicht eingecheckt).
		// Die Sprache liegt im localStorage; ohne Eintrag gilt die Browsersprache, sonst Deutsch.
		paraglideVitePlugin({
			project: './project.inlang',
			outdir: './src/lib/paraglide',
			outputStructure: 'message-modules',
			strategy: ['localStorage', 'preferredLanguage', 'baseLocale'],
			emitTsDeclarations: true
		})
	],
	test: {
		include: ['src/**/*.{test,spec}.ts'],
		environment: 'node'
	}
});
