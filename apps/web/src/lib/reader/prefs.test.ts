import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import {
	DEFAULT_PREFS,
	loadPrefs,
	parsePrefs,
	resolvePrefs,
	savePrefs,
	seriesScope,
	spreadOptionsFor,
	viewMode
} from './prefs.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(() => {
	db = new ReaderDb(`prefs-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

describe('Einstellungen lesen und auflösen', () => {
	it('übernimmt nur gültige Werte', () => {
		expect(
			parsePrefs({
				direction: 'rtl',
				layout: 'kaputt',
				fit: 'width',
				coverAlone: 'ja',
				offset: true,
				tapZones: 'off',
				fremd: 1
			})
		).toEqual({ direction: 'rtl', fit: 'width', offset: true, tapZones: 'off' });
		expect(parsePrefs(undefined)).toEqual({});
	});

	it('Manga-Bibliotheken starten rechts nach links (FR-202)', () => {
		expect(resolvePrefs({}, 'manga').direction).toBe('rtl');
		expect(resolvePrefs({}, 'comic').direction).toBe('ltr');
		expect(resolvePrefs({}).direction).toBe('ltr');
	});

	it('ordnet Serie vor Bibliothek vor global vor Manga-Vorgabe', () => {
		expect(
			resolvePrefs(
				{ global: { direction: 'vertical' }, library: { fit: 'width' }, series: { fit: 'height' } },
				'manga'
			)
		).toMatchObject({ direction: 'vertical', fit: 'height' });
		expect(resolvePrefs({ series: { direction: 'ltr' } }, 'manga').direction).toBe('ltr');
	});
});

describe('Anzeigeart', () => {
	const base = { ...DEFAULT_PREFS };

	it('auto: Querformat doppelt, Hochformat einzeln', () => {
		expect(viewMode(base, true)).toEqual({ mode: 'paged', direction: 'ltr', layout: 'double' });
		expect(viewMode(base, false)).toEqual({ mode: 'paged', direction: 'ltr', layout: 'single' });
	});

	it('double und single gelten unabhängig von der Ausrichtung', () => {
		expect(viewMode({ ...base, layout: 'double' }, false).layout).toBe('double');
		expect(viewMode({ ...base, layout: 'single' }, true).layout).toBe('single');
	});

	it('vertikales Blättern zeigt nie Doppelseiten', () => {
		expect(viewMode({ ...base, direction: 'vertical', layout: 'double' }, true).layout).toBe(
			'single'
		);
	});

	it('Webtoon und Layout scroll sind dasselbe', () => {
		expect(viewMode({ ...base, direction: 'webtoon' }, true).mode).toBe('scroll');
		expect(viewMode({ ...base, layout: 'scroll', direction: 'rtl' }, true)).toEqual({
			mode: 'scroll',
			direction: 'webtoon',
			layout: 'scroll'
		});
	});

	it('gibt Richtung, Versatz und Titelseite an den Seitenplan weiter', () => {
		expect(
			spreadOptionsFor({ ...base, direction: 'rtl', offset: true, coverAlone: false }, true)
		).toEqual({ direction: 'rtl', layout: 'double', offset: true, coverAlone: false });
	});
});

describe('Speichern je Serie', () => {
	const scopes = { libraryKey: 'kavita:2', seriesKey: 'kavita:4' };

	it('lädt ohne gespeicherte Werte die Vorgaben, bei Manga-Bibliothek rechts nach links', async () => {
		expect(await loadPrefs(repos, scopes)).toEqual(DEFAULT_PREFS);
		await repos.libraries.replaceForSource('kavita', [
			{ id: 'kavita:2', name: 'Manga', type: 'manga', fetchedAt: 1 }
		]);
		expect((await loadPrefs(repos, scopes)).direction).toBe('rtl');
	});

	it('merkt Richtung und Versatz pro Serie, andere Serien bleiben unberührt', async () => {
		await savePrefs(repos, seriesScope('kavita:4'), { direction: 'rtl' });
		await savePrefs(repos, seriesScope('kavita:4'), { offset: true });
		expect(await loadPrefs(repos, scopes)).toMatchObject({ direction: 'rtl', offset: true });
		expect(await loadPrefs(repos, { libraryKey: 'kavita:2', seriesKey: 'kavita:5' })).toEqual(
			DEFAULT_PREFS
		);
		const record = await repos.readerPrefs.get('series:kavita:4');
		expect(record?.prefs).toEqual({ direction: 'rtl', offset: true });
	});

	it('verwirft beschädigte gespeicherte Werte', async () => {
		await repos.readerPrefs.put({ scope: 'series:kavita:4', prefs: { fit: 'banane', offset: 3 } });
		expect(await loadPrefs(repos, scopes)).toEqual(DEFAULT_PREFS);
	});
});

describe('PDF-Voreinstellungen (FR-402)', () => {
	const scopes = { libraryKey: 'kavita:2', seriesKey: 'kavita:3', format: 'pdf' as const };

	it('PDFs starten mit Breite und Einzelseite, Bilder nicht', async () => {
		expect(await loadPrefs(repos, scopes)).toEqual({
			...DEFAULT_PREFS,
			fit: 'width',
			layout: 'single'
		});
		expect(await loadPrefs(repos, { ...scopes, format: 'image' })).toEqual(DEFAULT_PREFS);
		expect(await loadPrefs(repos, { ...scopes, format: undefined })).toEqual(DEFAULT_PREFS);
	});

	it('gilt nur, solange für die Serie nichts anderes gespeichert ist', async () => {
		await savePrefs(repos, seriesScope('kavita:3'), { fit: 'height' });
		expect(await loadPrefs(repos, scopes)).toMatchObject({ fit: 'height', layout: 'single' });
		await savePrefs(repos, seriesScope('kavita:3'), { layout: 'double' });
		expect(await loadPrefs(repos, scopes)).toMatchObject({ fit: 'height', layout: 'double' });
	});

	it('bleibt erhalten, wenn für die Serie nur etwas anderes gespeichert ist', async () => {
		await savePrefs(repos, seriesScope('kavita:3'), { direction: 'rtl' });
		expect(await loadPrefs(repos, scopes)).toMatchObject({
			direction: 'rtl',
			fit: 'width',
			layout: 'single'
		});
	});

	it('Werte einer anderen Serie ändern nichts', async () => {
		await savePrefs(repos, seriesScope('kavita:9'), { fit: 'original' });
		expect(await loadPrefs(repos, scopes)).toMatchObject({ fit: 'width' });
	});

	it('ordnet die PDF-Vorgabe über die Manga-Vorgabe und unter Serie und Liste', () => {
		expect(resolvePrefs({}, 'manga', 'pdf')).toMatchObject({
			direction: 'rtl',
			fit: 'width',
			layout: 'single'
		});
		expect(resolvePrefs({ series: { fit: 'contain' } }, undefined, 'pdf').fit).toBe('contain');
		expect(resolvePrefs({ list: { layout: 'auto' } }, undefined, 'pdf').layout).toBe('auto');
	});

	it('zeigt im Querformat trotz Automatik eine Einzelseite', async () => {
		const prefs = await loadPrefs(repos, scopes);
		expect(viewMode(prefs, true)).toMatchObject({ mode: 'paged', layout: 'single' });
	});
});
