import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import {
	BACKGROUNDS,
	BACKGROUND_COLORS,
	DEFAULT_PREFS,
	globalScope,
	libraryScope,
	listScope,
	loadPrefs,
	parsePrefs,
	prefSource,
	promoteSeriesToLibrary,
	resetSeriesPrefs,
	resolvePrefs,
	saveReaderChanges,
	savePrefs,
	seriesScope,
	spreadOptionsFor,
	splitChanges,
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

describe('Drei Ebenen: global, Bibliothek, Serie (T-601, FR-601)', () => {
	const inLibrary = (seriesId: number) => ({
		libraryKey: 'kavita:2',
		seriesKey: `kavita:${seriesId}`
	});

	it('eine für eine Serie geänderte Leserichtung gilt nur für diese Serie', async () => {
		await savePrefs(repos, seriesScope('kavita:4'), { direction: 'rtl' });
		expect((await loadPrefs(repos, inLibrary(4))).direction).toBe('rtl');
		expect((await loadPrefs(repos, inLibrary(5))).direction).toBe('ltr');
	});

	it('die genaueste Ebene gewinnt: Serie vor Bibliothek vor global', async () => {
		await savePrefs(repos, globalScope(), { fit: 'width', tapZones: 'off' });
		await savePrefs(repos, libraryScope('kavita:2'), { fit: 'height', direction: 'rtl' });
		await savePrefs(repos, seriesScope('kavita:4'), { direction: 'ltr' });
		expect(await loadPrefs(repos, inLibrary(4))).toMatchObject({
			fit: 'height',
			direction: 'ltr',
			tapZones: 'off'
		});
		expect(await loadPrefs(repos, inLibrary(5))).toMatchObject({
			fit: 'height',
			direction: 'rtl',
			tapZones: 'off'
		});
	});

	it('die Leseliste gewinnt über die Serie', async () => {
		await savePrefs(repos, seriesScope('kavita:4'), { readAhead: true });
		await savePrefs(repos, listScope('kavita:1'), { readAhead: false });
		expect((await loadPrefs(repos, { ...inLibrary(4), listKey: 'kavita:1' })).readAhead).toBe(
			false
		);
	});

	it('benennt die Ebene, die einen Wert liefert', () => {
		const layers = {
			global: { tapZones: 'off' as const },
			library: { fit: 'height' as const },
			series: { direction: 'rtl' as const }
		};
		expect(prefSource(layers, 'direction')).toBe('series');
		expect(prefSource(layers, 'fit')).toBe('library');
		expect(prefSource(layers, 'tapZones')).toBe('global');
		expect(prefSource(layers, 'offset')).toBe('default');
		expect(prefSource({ ...layers, list: { direction: 'ltr' } }, 'direction')).toBe('list');
	});

	describe('"Als Standard für diese Bibliothek übernehmen"', () => {
		it('schreibt die Serien-Werte in den Bereich der Bibliothek', async () => {
			await savePrefs(repos, seriesScope('kavita:4'), { direction: 'rtl', fit: 'width' });
			const promoted = await promoteSeriesToLibrary(repos, 'kavita:4', 'kavita:2');
			expect(promoted.sort()).toEqual(['direction', 'fit']);
			expect((await repos.readerPrefs.get('library:kavita:2'))?.prefs).toEqual({
				direction: 'rtl',
				fit: 'width'
			});
			// Eine andere Serie der Bibliothek übernimmt sie, die erste behält ihre eigenen.
			expect(await loadPrefs(repos, inLibrary(5))).toMatchObject({
				direction: 'rtl',
				fit: 'width'
			});
		});

		it('ergänzt vorhandene Bibliotheks-Werte, statt sie zu ersetzen', async () => {
			await savePrefs(repos, libraryScope('kavita:2'), { tapZones: 'l-shaped' });
			await savePrefs(repos, seriesScope('kavita:4'), { offset: true });
			await promoteSeriesToLibrary(repos, 'kavita:4', 'kavita:2');
			expect((await repos.readerPrefs.get('library:kavita:2'))?.prefs).toEqual({
				tapZones: 'l-shaped',
				offset: true
			});
		});

		it('übernimmt nichts, wenn die Serie keine eigenen Werte hat', async () => {
			expect(await promoteSeriesToLibrary(repos, 'kavita:4', 'kavita:2')).toEqual([]);
			expect(await repos.readerPrefs.get('library:kavita:2')).toBeUndefined();
		});

		it('lässt Serien mit eigenen Werten unverändert', async () => {
			await savePrefs(repos, seriesScope('kavita:4'), { direction: 'rtl' });
			await savePrefs(repos, seriesScope('kavita:5'), { direction: 'vertical' });
			await promoteSeriesToLibrary(repos, 'kavita:4', 'kavita:2');
			expect((await loadPrefs(repos, inLibrary(5))).direction).toBe('vertical');
		});

		it('"Zurücksetzen" lässt die Serie der Bibliothek folgen', async () => {
			await savePrefs(repos, libraryScope('kavita:2'), { fit: 'height' });
			await savePrefs(repos, seriesScope('kavita:4'), { fit: 'width' });
			await resetSeriesPrefs(repos, 'kavita:4');
			expect((await loadPrefs(repos, inLibrary(4))).fit).toBe('height');
		});
	});
});

describe('Anzeige-Komfort (T-604, FR-606, FR-607, FR-609)', () => {
	it('liest nur gültige Helligkeit, Sepia, Hintergrund und Schalter', () => {
		expect(
			parsePrefs({
				brightness: 0.6,
				sepia: 0.4,
				background: 'paper',
				keepAwake: true,
				splitWide: true
			})
		).toEqual({
			brightness: 0.6,
			sepia: 0.4,
			background: 'paper',
			keepAwake: true,
			splitWide: true
		});
		expect(parsePrefs({ brightness: 0.05, sepia: 5, background: 'rosa', keepAwake: 'ja' })).toEqual(
			{}
		);
		expect(parsePrefs({ brightness: 1.5 })).toEqual({});
	});

	it('hat Vorgaben ohne Filter und ohne Wach-Sperre', () => {
		expect(DEFAULT_PREFS).toMatchObject({
			brightness: 1,
			sepia: 0,
			background: 'black',
			keepAwake: false,
			splitWide: false
		});
		expect(Object.keys(BACKGROUND_COLORS).sort()).toEqual([...BACKGROUNDS].sort());
	});

	it('trennt Geräte-Einstellungen von Serien-Einstellungen', () => {
		expect(
			splitChanges({ brightness: 0.5, direction: 'rtl', keepAwake: true, offset: true })
		).toEqual({
			device: { brightness: 0.5, keepAwake: true },
			series: { direction: 'rtl', offset: true }
		});
	});

	it('speichert Filter global und Richtung je Serie', async () => {
		await saveReaderChanges(repos, seriesScope('kavita:4'), {
			brightness: 0.5,
			sepia: 0.3,
			direction: 'rtl'
		});
		expect((await repos.readerPrefs.get('global'))?.prefs).toEqual({ brightness: 0.5, sepia: 0.3 });
		expect((await repos.readerPrefs.get('series:kavita:4'))?.prefs).toEqual({ direction: 'rtl' });
		// Der Filter gilt für jede Serie, die Richtung nur für diese.
		const other = await loadPrefs(repos, { libraryKey: 'kavita:2', seriesKey: 'kavita:5' });
		expect(other).toMatchObject({ brightness: 0.5, sepia: 0.3, direction: 'ltr' });
	});

	it('merkt Versatz und Titelseite pro Serie (FR-609)', async () => {
		await saveReaderChanges(repos, seriesScope('kavita:4'), { offset: true, coverAlone: false });
		const here = await loadPrefs(repos, { libraryKey: 'kavita:2', seriesKey: 'kavita:4' });
		const there = await loadPrefs(repos, { libraryKey: 'kavita:2', seriesKey: 'kavita:5' });
		expect(here).toMatchObject({ offset: true, coverAlone: false });
		expect(there).toMatchObject({ offset: false, coverAlone: true });
	});
});
