import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';

export default ts.config(
	{
		ignores: [
			'**/build/',
			'**/.svelte-kit/',
			'**/dist/',
			'**/coverage/',
			'**/node_modules/',
			'.cache/',
			'plan/tools/node_modules/',
			'packages/mock-kavita/fixtures/'
		]
	},
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs.recommended,
	...svelte.configs.prettier,
	{
		languageOptions: {
			globals: { ...globals.browser, ...globals.node }
		},
		rules: {
			// TypeScript prüft Namen selbst; no-undef erzeugt bei Typen und Svelte-Runes Fehlalarme.
			'no-undef': 'off'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: { parser: ts.parser }
		}
	},
	{
		// Der Service Worker läuft in einem Worker-Kontext, nicht im Fenster.
		files: ['apps/web/src/service-worker/**/*.ts'],
		languageOptions: {
			globals: { ...globals.serviceworker }
		}
	},
	{
		// Werkzeuge und Skripte laufen unter Node.
		files: ['**/*.mjs', 'plan/tools/**', 'packages/*/src/**', 'apps/web/scripts/**'],
		languageOptions: {
			globals: { ...globals.node }
		}
	}
);
