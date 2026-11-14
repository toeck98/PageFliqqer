import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadEngine } from '#lib/downloads/engine.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import {
	GLOSSARY_EXPORT_FORMAT,
	MAX_GLOSSARY_ENTRIES,
	MAX_TERM_LENGTH,
	addEntry,
	cleanEntry,
	exportGlossaries,
	importGlossaries,
	loadGlossary,
	normalizeEntries,
	removeEntry,
	saveGlossary
} from './glossary.ts';
import { TRANSLATE_SETTINGS, languageChoices, languageName } from './prefs.ts';
import { loadTranslation, removeTranslations, saveTranslation, translatedPages } from './store.ts';
import type { Block } from './types.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;

beforeEach(() => {
	db = new ReaderDb(`translate-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const block = (id: string, x = 0.1, y = 0.1): Block => ({
	id,
	bbox: { x, y, w: 0.2, h: 0.1 },
	kind: 'speech',
	original: `o-${id}`,
	translated: `t-${id}`
});

const save = (page: number, blocks: Block[], fullPage = false, lang = 'de', now = 10) =>
	saveTranslation(repos, {
		chapterKey: 'kavita:101',
		page,
		targetLang: lang,
		blocks,
		fullPage,
		provider: 'fake',
		model: 'fake-1',
		now
	});

describe('Lokaler Übersetzungs-Cache (T-705)', () => {
	it('speichert und liest Blöcke; unbekannte Seite: undefined', async () => {
		await save(2, [block('a')]);
		expect((await loadTranslation(repos, 'kavita:101', 2, 'de'))?.blocks).toHaveLength(1);
		expect(await loadTranslation(repos, 'kavita:101', 3, 'de')).toBeUndefined();
		expect(await loadTranslation(repos, 'kavita:101', 2, 'en')).toBeUndefined();
	});

	it('der Eintrag wächst mit jeder Blase und behält createdAt', async () => {
		await save(0, [block('a', 0.1, 0.1)], false, 'de', 10);
		const next = await save(0, [block('b', 0.6, 0.6)], false, 'de', 99);
		expect(next.blocks.map((b) => b.id)).toEqual(['a', 'b']);
		expect(next.createdAt).toBe(10);
		expect(next.fullPage).toBe(false);
	});

	it('eine ganz übersetzte Seite bleibt ganz, auch wenn danach eine Blase dazukommt', async () => {
		await save(0, [block('a')], true);
		const next = await save(0, [block('b', 0.6, 0.6)], false);
		expect(next.fullPage).toBe(true);
	});

	it('translatedPages nennt die Seiten der Sprache, sortiert, mit ganzen Seiten', async () => {
		await save(5, [block('a')]);
		await save(1, [block('a')], true);
		await save(3, [block('a')], false, 'en');
		expect(await translatedPages(repos, 'kavita:101', 'de')).toEqual({ pages: [1, 5], full: [1] });
		expect(await translatedPages(repos, 'kavita:101', 'en')).toEqual({ pages: [3], full: [] });
		expect(await translatedPages(repos, 'kavita:999', 'de')).toEqual({ pages: [], full: [] });
	});

	it('unbrauchbare gespeicherte Blöcke fallen beim Lesen weg', async () => {
		await repos.translations.put({
			chapterId: 'kavita:101',
			page: 0,
			targetLang: 'de',
			blocks: [block('ok'), { id: 'kaputt', bbox: { x: 5 } }, 'text', null],
			fullPage: false,
			provider: 'p',
			model: 'm',
			createdAt: 1
		});
		expect((await loadTranslation(repos, 'kavita:101', 0, 'de'))?.blocks.map((b) => b.id)).toEqual([
			'ok'
		]);
	});

	it('removeTranslations löscht alle Seiten des Kapitels, andere Kapitel bleiben', async () => {
		await save(0, [block('a')]);
		await save(1, [block('a')], false, 'en');
		await saveTranslation(repos, {
			chapterKey: 'kavita:102',
			page: 0,
			targetLang: 'de',
			blocks: [block('a')],
			fullPage: false,
			provider: 'p',
			model: 'm',
			now: 1
		});
		await removeTranslations(repos, 'kavita:101');
		expect(await repos.translations.byChapter('kavita:101')).toEqual([]);
		expect(await repos.translations.byChapter('kavita:102')).toHaveLength(1);
	});

	it('die Download-Engine löscht Übersetzungen mit dem Kapitel', async () => {
		await save(0, [block('a')]);
		const storage = { remove: async () => undefined } as never;
		const engine = new DownloadEngine({
			repos,
			storage,
			sourceFor: () => {
				throw new Error('nicht gebraucht');
			},
			isOnline: () => true,
			now: () => 1
		} as never);
		await engine.remove('kavita:101');
		expect(await repos.translations.byChapter('kavita:101')).toEqual([]);
	});
});

describe('Namensliste (T-709)', () => {
	it('cleanEntry kürzt Leerraum und Länge, leere Einträge fallen weg', () => {
		expect(cleanEntry({ source: '  Taro ', target: ' Taro ' })).toEqual({
			source: 'Taro',
			target: 'Taro'
		});
		expect(cleanEntry({ source: '', target: 'x' })).toBeUndefined();
		expect(cleanEntry({ source: 'x', target: '   ' })).toBeUndefined();
		expect(cleanEntry({ source: 'a'.repeat(500), target: 'b' })?.source).toHaveLength(
			MAX_TERM_LENGTH
		);
	});

	it('gleiche Quellbegriffe zählen einmal, der letzte gewinnt, ohne Beachtung der Schreibweise', () => {
		const result = normalizeEntries([
			{ source: 'Sakura', target: 'Kirschblüte' },
			{ source: 'sakura', target: 'Sakura' }
		]);
		expect(result).toEqual([{ source: 'sakura', target: 'Sakura' }]);
	});

	it('addEntry fügt hinzu, ersetzt und meldet Fehler', () => {
		const first = addEntry([], { source: 'Tokyo', target: 'Tokio' });
		expect(first).toEqual({
			ok: true,
			entries: [{ source: 'Tokyo', target: 'Tokio' }],
			replaced: false
		});
		const replaced = addEntry(first.ok ? first.entries : [], { source: 'tokyo', target: 'Tōkyō' });
		expect(replaced).toMatchObject({ ok: true, replaced: true });
		expect(addEntry([], { source: '', target: 'x' })).toEqual({ ok: false, reason: 'empty' });
		const full = Array.from({ length: MAX_GLOSSARY_ENTRIES }, (_, i) => ({
			source: `s${i}`,
			target: `t${i}`
		}));
		expect(addEntry(full, { source: 'neu', target: 'neu' })).toEqual({ ok: false, reason: 'full' });
		expect(addEntry(full, { source: 's1', target: 'anders' })).toMatchObject({ ok: true });
	});

	it('removeEntry entfernt nach Quellbegriff', () => {
		expect(removeEntry([{ source: 'A', target: 'B' }], 'a')).toEqual([]);
	});

	it('speichern und laden je Serie und Sprache', async () => {
		await saveGlossary(repos, 'kavita:1', 'de', [{ source: 'A', target: 'B' }], 5);
		expect(await loadGlossary(repos, 'kavita:1', 'de')).toEqual([{ source: 'A', target: 'B' }]);
		expect(await loadGlossary(repos, 'kavita:1', 'en')).toEqual([]);
		expect(await loadGlossary(repos, 'kavita:2', 'de')).toEqual([]);
	});

	it('Export enthält nur Begriffe und leere Listen nicht; Import führt zusammen', async () => {
		await saveGlossary(repos, 'kavita:1', 'de', [{ source: 'A', target: 'B' }], 5);
		await saveGlossary(repos, 'kavita:2', 'de', [], 5);
		const exported = await exportGlossaries(repos);
		expect(exported.format).toBe(GLOSSARY_EXPORT_FORMAT);
		expect(exported.glossaries).toHaveLength(1);
		expect(JSON.stringify(exported)).not.toMatch(/authKey|x-api-key|token/i);

		// Einspielen in eine zweite, leere Datenbank mit eigenem Eintrag für dieselbe Liste.
		const other = new ReaderDb(`translate-import-${n++}`);
		try {
			const target = createRepos(other);
			await saveGlossary(target, 'kavita:1', 'de', [{ source: 'C', target: 'D' }], 1);
			const result = await importGlossaries(target, JSON.parse(JSON.stringify(exported)), 20);
			expect(result).toEqual({ ok: true, lists: 1, entries: 2 });
			expect((await loadGlossary(target, 'kavita:1', 'de')).map((e) => e.source).sort()).toEqual([
				'A',
				'C'
			]);
		} finally {
			other.close();
			await other.delete();
		}
	});

	it('Import: falsches Format und neuere Version werden abgelehnt', async () => {
		expect(await importGlossaries(repos, { foo: 1 }, 1)).toEqual({ ok: false, reason: 'format' });
		expect(
			await importGlossaries(
				repos,
				{ format: GLOSSARY_EXPORT_FORMAT, version: 99, glossaries: [] },
				1
			)
		).toEqual({ ok: false, reason: 'version' });
	});
});

describe('Einstellungen der Übersetzung', () => {
	it('Zielsprache prüft den Code, Standard Deutsch', () => {
		expect(TRANSLATE_SETTINGS.targetLang.default).toBe('de');
		expect(TRANSLATE_SETTINGS.targetLang.parse('pt-BR')).toBe('pt-BR');
		expect(TRANSLATE_SETTINGS.targetLang.parse('Deutsch!')).toBeUndefined();
		expect(TRANSLATE_SETTINGS.targetLang.parse(5)).toBeUndefined();
	});

	it('Quellsprache darf leer sein (automatisch)', () => {
		expect(TRANSLATE_SETTINGS.sourceLang.parse('')).toBe('');
		expect(TRANSLATE_SETTINGS.sourceLang.parse('ja')).toBe('ja');
		expect(TRANSLATE_SETTINGS.sourceLang.parse('xx yy')).toBeUndefined();
	});

	it('Anzeigeart: nur overlay oder list', () => {
		expect(TRANSLATE_SETTINGS.display.default).toBe('overlay');
		expect(TRANSLATE_SETTINGS.display.parse('list')).toBe('list');
		expect(TRANSLATE_SETTINGS.display.parse('grid')).toBeUndefined();
	});

	it('languageChoices nimmt die Liste des Dienstes und hält die gewählte Sprache drin', () => {
		expect(languageChoices(['de', 'en'], 'de')).toEqual(['de', 'en']);
		expect(languageChoices(['en'], 'de')).toEqual(['de', 'en']);
		expect(languageChoices([], 'de')).toContain('ja');
	});

	it('languageName fällt bei Fehlern auf den Code zurück', () => {
		expect(languageName('de', 'en')).toMatch(/german/i);
		expect(languageName('!!', 'en')).toBe('!!');
	});
});
