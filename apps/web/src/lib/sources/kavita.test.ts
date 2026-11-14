// Kavita-Quelle gegen den Mock-Kavita-Server (T-010) über HTTP.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KEY, createMockKavita } from '../../../../../packages/mock-kavita/src/server.ts';
import { NotFoundError, OfflineError, UnauthorizedError } from './errors.ts';
import { KAVITA_CAPABILITIES, createKavitaSource, formatOf, libraryKindOf } from './kavita.ts';
import { createSourceFromRecord } from './registry.ts';
import { kavitaSourceRecord } from './kavita.ts';
import { SourceRegistry } from './registry.ts';
import { createFakeSource } from './fake-source.ts';

const mock = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
let base = '';

beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());

const source = (key: string | undefined = DEFAULT_KEY, id?: string) =>
	createKavitaSource({ baseUrl: base, getAuthKey: () => key, id });

describe('Kavita-Quelle', () => {
	it('bildet Formate und Bibliotheksarten ab', () => {
		expect(formatOf(0)).toBe('image');
		expect(formatOf(1)).toBe('image');
		expect(formatOf(3)).toBe('epub');
		expect(formatOf(4)).toBe('pdf');
		expect(formatOf(undefined)).toBe('image');
		expect(libraryKindOf(0)).toBe('manga');
		expect(libraryKindOf(5)).toBe('comicVine');
		expect(libraryKindOf(99)).toBe('other');
	});

	it('meldet Fähigkeiten und prüft die Verbindung', async () => {
		const s = source();
		expect(s.capabilities).toEqual(KAVITA_CAPABILITIES);
		const status = await s.status();
		expect(status.version).toBe('0.9.1.22');
		expect(status.username).toBeTruthy();
		expect(status.keyExpiresAt).toMatch(/^2099/);
	});

	it('liefert Schlüssel der Form kavita:<Zahl> und seitenweise Serien', async () => {
		const s = source();
		const libs = await s.libraries();
		expect(libs.map((l) => l.key)).toEqual(['kavita:1', 'kavita:2']);
		const page = await s.series({ libraryKey: 'kavita:2', pageNumber: 1, pageSize: 2 });
		expect(page.items).toHaveLength(2);
		expect(page.totalItems).toBe(3);
		for (const item of page.items) {
			expect(item.key).toMatch(/^kavita:\d+$/);
			expect(item.libraryKey).toBe('kavita:2');
		}
	});

	it('baut die Serienansicht mit Bänden und Kapiteln', async () => {
		const s = source();
		const detail = await s.seriesDetail('kavita:1');
		expect(detail.series.key).toBe('kavita:1');
		const chapters = [...detail.volumes.flatMap((v) => v.chapters), ...detail.looseChapters];
		expect(chapters.length).toBeGreaterThan(0);
		for (const c of chapters) {
			expect(c.key).toMatch(/^kavita:\d+$/);
			expect(c.seriesKey).toBe('kavita:1');
			expect(c.volumeKey).toMatch(/^kavita:\d+$/);
		}
		expect(chapters.map((c) => c.key)).toContain('kavita:101');
	});

	it('beschreibt Einheiten, holt Seiten und Cover', async () => {
		const s = source();
		const unit = await s.describeUnit('kavita:101', { includeDimensions: true });
		expect(unit.pages).toBeGreaterThan(0);
		expect(unit.dimensions?.length).toBe(unit.pages);
		expect(unit.dimensions?.[0]?.page).toBe(0);
		expect((await s.fetchPage('kavita:101', 0)).type).toBe('image/png');
		expect((await s.cover({ art: 'series', key: 'kavita:1' })).size).toBeGreaterThan(100);
	});

	it('reicht extractPdf an chapter-info und Seitenbild durch (D-07)', async () => {
		const urls: URL[] = [];
		const s = createKavitaSource({
			baseUrl: base,
			getAuthKey: () => DEFAULT_KEY,
			fetch: (input, init) => {
				const request = input instanceof Request ? input : new Request(input, init);
				urls.push(new URL(request.url));
				return globalThis.fetch(request);
			}
		});
		const extract = (path: string) =>
			urls.filter((u) => u.pathname === path).map((u) => u.searchParams.get('extractPdf'));

		// Ohne Angabe bleibt extractPdf aus.
		await s.describeUnit('kavita:101');
		await s.fetchPage('kavita:101', 0);
		expect(extract('/api/Reader/chapter-info')).toEqual(['false']);
		expect(extract('/api/Reader/image')).toEqual(['false']);

		// Mit Angabe geht es bei beiden Aufrufen mit.
		const unit = await s.describeUnit('kavita:301', { includeDimensions: true, extractPdf: true });
		const blob = await s.fetchPage('kavita:301', 0, { extractPdf: true });
		expect(extract('/api/Reader/chapter-info')).toEqual(['false', 'true']);
		expect(extract('/api/Reader/image')).toEqual(['false', 'true']);
		expect(unit.format).toBe('pdf');
		expect(unit.pages).toBe(12);
		expect(unit.dimensions).toHaveLength(12);
		expect(blob.type).toBe('image/png');
	});

	it('liefert EPUB-Beschreibung, Inhaltsverzeichnis, rohes HTML und Ressourcen (D-08)', async () => {
		const s = source();
		expect(s.capabilities.epub).toBe(true);
		const info = await s.bookInfo('kavita:401');
		expect(info).toMatchObject({
			key: 'kavita:401',
			seriesKey: 'kavita:5',
			volumeKey: 'kavita:15',
			libraryKey: 'kavita:2',
			pages: 5
		});
		const toc = await s.bookChapters('kavita:401');
		expect(toc[0]).toEqual({ title: 'Abschnitt 1', part: 'kap-0', page: 0, children: [] });

		const html = await s.fetchBookPage('kavita:401', 0);
		expect(html).toContain('class="reading-section"');
		const resource = await s.fetchBookResource('kavita:401', 'cover.svg');
		expect(resource.type).toBe('image/svg+xml');
		await expect(s.fetchBookPage('kavita:401', 99)).rejects.toBeInstanceOf(NotFoundError);
		await expect(s.fetchBookResource('kavita:101', 'cover.svg')).rejects.toBeInstanceOf(
			NotFoundError
		);
	});

	it('weist Schlüssel fremder Quellen bei Book-Aufrufen ab', async () => {
		await expect(source().bookInfo('andere:401')).rejects.toThrow(/gehört nicht zur Quelle/);
	});

	it('liest und schreibt den Lesestand', async () => {
		const s = source();
		const before = await s.getProgress('kavita:101');
		await s.saveProgress({ ...before, pageNum: 7 });
		expect((await s.getProgress('kavita:101')).pageNum).toBe(7);
	});

	it('liefert Weiterlesen-Punkt und Nachbarkapitel, null am Rand', async () => {
		const s = source();
		expect(await s.continuePoint('kavita:1')).toBe('kavita:101');
		const request = {
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			chapterKey: 'kavita:101'
		};
		expect(await s.adjacentChapter({ ...request, direction: 'next' })).toBeNull();
		expect(await s.adjacentChapter({ ...request, direction: 'prev' })).toBeNull();
	});

	it('liefert Nachbareinträge der Leseliste, null am Rand', async () => {
		const s = source();
		const list = (await s.readingLists({ pageNumber: 1, pageSize: 20 })).items[0]!.key;
		const items = await s.readingListItems(list);
		const first = items[0]!.chapterKey;
		const second = items[1]!.chapterKey;
		expect(
			await s.adjacentReadingListChapter({
				readingListKey: list,
				chapterKey: first,
				direction: 'next'
			})
		).toBe(second);
		expect(
			await s.adjacentReadingListChapter({
				readingListKey: list,
				chapterKey: second,
				direction: 'prev'
			})
		).toBe(first);
		expect(
			await s.adjacentReadingListChapter({
				readingListKey: list,
				chapterKey: first,
				direction: 'prev'
			})
		).toBeNull();
	});

	it('schätzt Größen für Kapitel, Band, Serie und Leseliste (A-32 bis A-34, A-42)', async () => {
		const s = source();
		const chapter = await s.estimateSize('chapter', 'kavita:101');
		expect(chapter).toBe(3_000_000);
		const volume = await s.estimateSize('volume', 'kavita:11');
		const series = await s.estimateSize('series', 'kavita:1');
		expect(volume).toBeGreaterThanOrEqual(chapter as number);
		expect(series).toBeGreaterThanOrEqual(volume as number);
		const list = (await s.readingLists({ pageNumber: 1, pageSize: 20 })).items[0]!.key;
		expect(await s.estimateSize('readingList', list)).toBeGreaterThan(0);
		await expect(s.estimateSize('series', 'kavita:9999')).rejects.toBeInstanceOf(NotFoundError);
		await expect(s.estimateSize('series', 'komga:1')).rejects.toThrow(/gehört nicht zur Quelle/);
	});

	it('liefert Leselisten in Reihenfolge', async () => {
		const s = source();
		const lists = await s.readingLists({ pageNumber: 1, pageSize: 20 });
		expect(lists.items.length).toBeGreaterThan(0);
		const key = lists.items[0]!.key;
		const items = await s.readingListItems(key);
		expect(items.map((i) => i.order)).toEqual(items.map((i) => i.order).sort((a, b) => a - b));
		expect(items[0]?.readingListKey).toBe(key);
	});

	it('holt Vorschaubilder einzelner Seiten (A-18)', async () => {
		const blob = await source().thumbnail!('kavita:101', 3);
		expect(blob.type).toBe('image/png');
		expect(blob.size).toBeGreaterThan(50);
	});

	it('setzt, listet und entfernt Lesezeichen (A-25 bis A-27)', async () => {
		await mock.reset();
		const s = source();
		const ref = {
			chapterKey: 'kavita:101',
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			page: 4
		};
		await s.bookmark!(ref);
		await s.bookmark!({ ...ref, page: 9 });
		expect((await s.chapterBookmarks!('kavita:101')).map((b) => b.page).sort()).toEqual([4, 9]);
		await s.unbookmark!(ref);
		const left = await s.chapterBookmarks!('kavita:101');
		expect(left.map((b) => b.page)).toEqual([9]);
		expect(left[0]).toMatchObject({ chapterKey: 'kavita:101', seriesKey: 'kavita:1' });
	});

	it('markiert Kapitel, Bände und Serien als gelesen und ungelesen (A-24, A-53 bis A-57)', async () => {
		await mock.reset();
		const s = source();
		const read = async (chapter: string) => (await s.getProgress(chapter)).pageNum;
		const pages = (await s.describeUnit('kavita:101')).pages;

		await s.markRead!({ scope: 'chapter', key: 'kavita:101', seriesKey: 'kavita:1', read: true });
		expect(await read('kavita:101')).toBe(pages);
		await s.markRead!({ scope: 'chapter', key: 'kavita:101', seriesKey: 'kavita:1', read: false });
		expect(await read('kavita:101')).toBe(0);

		await s.markRead!({ scope: 'volume', key: 'kavita:11', seriesKey: 'kavita:1', read: true });
		expect(await read('kavita:101')).toBe(pages);
		await s.markRead!({ scope: 'volume', key: 'kavita:11', seriesKey: 'kavita:1', read: false });
		expect(await read('kavita:101')).toBe(0);

		await s.markRead!({ scope: 'series', key: 'kavita:1', seriesKey: 'kavita:1', read: true });
		expect(await read('kavita:101')).toBe(pages);
		await s.markRead!({ scope: 'series', key: 'kavita:1', seriesKey: 'kavita:1', read: false });
		expect(await read('kavita:101')).toBe(0);
	});

	it('liefert Sammlungen, ihre Serien und die Merkliste (A-35, A-58, A-59)', async () => {
		const s = source();
		const collections = await s.collections!();
		expect(collections).toEqual([
			expect.objectContaining({ key: 'kavita:1', title: 'Mock Sammlung', itemCount: 2 })
		]);
		const inside = await s.collectionSeries!('kavita:1', { pageNumber: 1, pageSize: 10 });
		expect(inside.items.map((i) => i.key)).toEqual(['kavita:1', 'kavita:4']);
		const wanted = await s.wantToRead!({ pageNumber: 1, pageSize: 10 });
		expect(wanted.items.map((i) => i.key)).toEqual(['kavita:2']);
		expect(wanted.totalItems).toBe(1);
	});

	it('lehnt Schlüssel anderer Quellen ab, bevor eine Anfrage hinausgeht', async () => {
		await expect(source().seriesDetail('komga:1')).rejects.toThrow(/gehört nicht zur Quelle/);
		await expect(source().fetchPage('kavita:abc', 0)).rejects.toThrow(/Ganzzahl/);
	});

	it('trägt eine eigene Quellenkennung in die Schlüssel', async () => {
		const page = await source(DEFAULT_KEY, 'zweit').series({ pageNumber: 1, pageSize: 5 });
		expect(page.items[0]?.key).toMatch(/^zweit:\d+$/);
	});

	it('bildet Fehler auf die Klassen ab', async () => {
		await expect(source().seriesDetail('kavita:9999')).rejects.toBeInstanceOf(NotFoundError);
		await expect(source('falsch').libraries()).rejects.toBeInstanceOf(UnauthorizedError);
		const unreachable = createKavitaSource({
			baseUrl: 'http://127.0.0.1:1',
			getAuthKey: () => 'x'
		});
		await expect(unreachable.libraries()).rejects.toBeInstanceOf(OfflineError);
	});
});

describe('Quellen aus Datensätzen', () => {
	it('baut eine Kavita-Quelle aus dem Datensatz und registriert sie neben einer zweiten', () => {
		const record = kavitaSourceRecord(1);
		expect(record).toMatchObject({
			id: 'kavita',
			kind: 'kavita',
			authKind: 'authkey',
			credential: null
		});
		const kavita = createSourceFromRecord(record, { getAuthKey: () => DEFAULT_KEY, baseUrl: base });
		const registry = new SourceRegistry();
		registry.register(kavita);
		registry.register(createFakeSource({ id: 'zweit' }));
		expect(registry.forKey('kavita:5')).toBe(kavita);
	});
});
