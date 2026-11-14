// Integrationstest: der echte Client gegen den Mock-Kavita-Server (T-010) über HTTP.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KEY, createMockKavita } from '../../mock-kavita/src/server.ts';
import { createKavitaApi } from './api.ts';
import { NotFoundError, UnauthorizedError } from './errors.ts';

const mock = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
let base = '';

beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());

const api = (key: string | undefined = DEFAULT_KEY) =>
	createKavitaApi({ baseUrl: base, getAuthKey: () => key });

describe('Client gegen Mock-Kavita', () => {
	it('prüft Erreichbarkeit, Key und Version (A-01 bis A-03)', async () => {
		const a = api();
		await a.health();
		expect((await a.authKeyExpires()).expiresAt).toMatch(/^2099/);
		expect((await a.serverInfo()).kavitaVersion).toBe('0.9.1.22');
	});

	it('listet Bibliotheken und Serien seitenweise (A-05, A-06)', async () => {
		const a = api();
		expect((await a.libraries()).map((l) => l.id)).toEqual([1, 2]);
		const first = await a.seriesPage({ libraryId: 2, pageNumber: 1, pageSize: 2 });
		expect(first.items).toHaveLength(2);
		expect(first.totalItems).toBe(3);
		expect(first.totalPages).toBe(2);
		const second = await a.seriesPage({ libraryId: 2, pageNumber: 2, pageSize: 2 });
		expect(second.items).toHaveLength(1);
	});

	it('liefert Bände mit Kapiteln und chapter-info mit Seitenmaßen (A-11, A-16)', async () => {
		const a = api();
		const volumes = await a.volumes(1);
		expect(volumes[0]?.chapters?.[0]?.id).toBe(101);
		const info = await a.chapterInfo(101, { includeDimensions: true });
		expect(info.pages).toBe(30);
		expect(info.pageDimensions).toHaveLength(30);
		expect(Array.isArray(info.doublePairs)).toBe(false);
	});

	it('lädt Cover und Seitenbilder als Blob (A-13, A-17)', async () => {
		const a = api();
		expect((await a.cover('series', 1)).size).toBeGreaterThan(100);
		expect((await a.cover('readinglist', 1)).size).toBeGreaterThan(100);
		expect((await a.pageImage(101, 0)).type).toBe('image/png');
	});

	it('liefert Buchinfo, Inhaltsverzeichnis, rohes Seiten-HTML und Ressourcen (A-28 bis A-31)', async () => {
		const a = api();
		const info = await a.bookInfo(401);
		expect(info.pages).toBe(5);
		expect(info.seriesFormat).toBe(3);
		const toc = await a.bookChapters(401);
		expect(toc).toHaveLength(5);
		expect(toc[2]).toMatchObject({ title: 'Abschnitt 3', part: 'kap-2', page: 2 });

		const html = await a.bookPage(401, 1);
		// Gemessen (T-008): rohes HTML, kein JSON-String; Ressourcen-URLs tragen Host und Schlüssel.
		expect(html.startsWith('<div class="book-content">')).toBe(true);
		expect(html).toContain('/api/book/401/book-resources?apiKey=');
		expect(html).toContain('id="p-1-1"');

		const resource = await a.bookResource(401, 'cover.svg');
		expect(resource.type).toBe('image/svg+xml');
		expect(await resource.text()).toContain('<svg');
		await expect(a.bookResource(401, 'gibt-es-nicht.png')).rejects.toBeInstanceOf(NotFoundError);
		await expect(a.bookInfo(101)).rejects.toBeInstanceOf(NotFoundError);
	});

	it('meldet Fortschritt und liest ihn zurück (A-19, A-20)', async () => {
		const a = api();
		await a.saveProgress({ libraryId: 1, seriesId: 1, volumeId: 11, chapterId: 101, pageNum: 5 });
		expect((await a.getProgress(101)).pageNum).toBe(5);
	});

	it('liefert Leselisten mit Einträgen in Reihenfolge (A-36 bis A-38)', async () => {
		const a = api();
		const lists = await a.readingLists({ pageNumber: 1, pageSize: 20 });
		expect(lists.items.length).toBeGreaterThan(0);
		const id = lists.items[0]?.id as number;
		expect((await a.readingList(id)).id).toBe(id);
		const items = await a.readingListItems(id);
		const orders = items.map((i) => i.order ?? 0);
		expect(orders).toEqual([...orders].sort((x, y) => x - y));
	});

	it('liefert Weiterlesen-Punkt und Nachbarkapitel (A-21 bis A-23)', async () => {
		const a = api();
		expect((await a.continuePoint(1)).id).toBe(101);
		const step = { seriesId: 1, volumeId: 11, currentChapterId: 101 };
		expect(await a.nextChapter(step)).toBeLessThanOrEqual(0);
		expect(await a.prevChapter(step)).toBeLessThanOrEqual(0);
	});

	it('liefert Nachbareinträge der Leseliste (A-39, A-40)', async () => {
		const a = api();
		const lists = await a.readingLists({ pageNumber: 1, pageSize: 20 });
		const readingListId = lists.items[0]?.id as number;
		const items = await a.readingListItems(readingListId);
		const first = items[0]?.chapterId as number;
		const second = items[1]?.chapterId as number;
		expect(await a.readingListNextChapter({ readingListId, currentChapterId: first })).toBe(second);
		expect(await a.readingListPrevChapter({ readingListId, currentChapterId: second })).toBe(first);
		expect(
			await a.readingListPrevChapter({ readingListId, currentChapterId: first })
		).toBeLessThanOrEqual(0);
	});

	it('liefert Größenabschätzungen (A-32 bis A-34, A-42)', async () => {
		const a = api();
		expect(await a.chapterSize(101)).toBe(3_000_000);
		expect(await a.volumeSize(11)).toBeGreaterThanOrEqual(3_000_000);
		expect(await a.seriesSize(1)).toBeGreaterThanOrEqual(3_000_000);
		const lists = await a.readingLists({ pageNumber: 1, pageSize: 20 });
		expect(await a.readingListSize(lists.items[0]?.id as number)).toBeGreaterThan(0);
		await expect(a.chapterSize(9999)).rejects.toBeInstanceOf(NotFoundError);
	});

	it('bildet 404 und 401 auf Fehlerklassen ab', async () => {
		await expect(api().series(9999)).rejects.toBeInstanceOf(NotFoundError);
		await expect(api('falscher-key').libraries()).rejects.toBeInstanceOf(UnauthorizedError);
	});
});
