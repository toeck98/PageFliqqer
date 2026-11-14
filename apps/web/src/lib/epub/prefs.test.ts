import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos } from '#lib/storage/repos/index.ts';
import {
	DEFAULT_EPUB_PREFS,
	epubCssVars,
	loadEpubPrefs,
	parseEpubPrefs,
	saveEpubPrefs
} from './prefs.ts';

describe('EPUB-Einstellungen (T-504)', () => {
	it('begrenzt und bereinigt gespeicherte Werte', () => {
		expect(
			parseEpubPrefs({
				fontSize: 99,
				lineHeight: 0.5,
				fontFamily: 'invalid',
				theme: 'sepia',
				layout: 'scroll'
			})
		).toEqual({
			fontSize: 28,
			lineHeight: 1.3,
			theme: 'sepia',
			layout: 'scroll'
		});
	});

	it('speichert und lädt Einstellungen dauerhaft', async () => {
		const db = new ReaderDb('epub-prefs');
		const repos = createRepos(db);
		expect(await loadEpubPrefs(repos)).toEqual(DEFAULT_EPUB_PREFS);

		const next = {
			...DEFAULT_EPUB_PREFS,
			fontSize: 22,
			theme: 'dark' as const,
			align: 'justify' as const
		};
		await saveEpubPrefs(repos, next);
		expect(await loadEpubPrefs(repos)).toEqual(next);
		await db.delete();
	});

	it('erzeugt passende CSS-Variablen für Theme und Typografie', () => {
		const vars = epubCssVars({
			...DEFAULT_EPUB_PREFS,
			theme: 'sepia',
			fontFamily: 'sans',
			fontSize: 20,
			margin: 'wide'
		});
		expect(vars['--epub-bg']).toBe('#f4ecd8');
		expect(vars['--epub-font-size']).toBe('20px');
		expect(vars['--epub-margin']).toBe('2.75rem');
	});
});
