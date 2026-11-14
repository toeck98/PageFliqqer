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
			'packages/mock-kavita/fixtures/',
			'packages/kavita-api/openapi.json',
			'packages/kavita-api/src/generated/',
			'apps/web/src/lib/paraglide/'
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
		// NFR-13 / D-20: Die App spricht nur über die Schnittstelle ContentSource mit Quellen. Das Paket
		// kavita-api darf deshalb nur unter apps/web/src/lib/sources/ importiert werden.
		files: ['apps/web/**/*.{ts,js,svelte}'],
		ignores: ['apps/web/src/lib/sources/**'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					patterns: [
						{
							group: ['@pagefliqqer/kavita-api', '@pagefliqqer/kavita-api/*', '**/kavita-api/**'],
							message:
								'kavita-api nur unter apps/web/src/lib/sources/ importieren; sonst über #lib/sources (ContentSource, NFR-13).'
						}
					]
				}
			]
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
