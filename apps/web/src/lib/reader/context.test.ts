import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_KEY, createMockKavita } from '../../../../../packages/mock-kavita/src/server.ts';
import { OfflineError, ServerError } from '#lib/sources/errors.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import { createKavitaSource } from '#lib/sources/kavita.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type {
	ChapterRecord,
	DownloadRecord,
	ProgressRecord,
	ReadingListItemRecord,
	VolumeRecord
} from '#lib/storage/schema.ts';
import {
	contextFromSearch,
	readerParams,
	createReadingContextService,
	firstUnfinishedEntry,
	orderSeriesChapters,
	type ChapterRef,
	type ReadingContext
} from './context.ts';

const mock = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
let base = '';
beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(() => {
	db = new ReaderDb(`context-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const key = (id: number) => `kavita:${id}`;
const volume = (id: number, number: number | null, seriesId = 1): VolumeRecord => ({
	id: key(id),
	seriesId: key(seriesId),
	number,
	name: `Band ${id}`,
	fetchedAt: 1
});
const chapter = (id: number, volumeId: number, sortOrder: number, seriesId = 1): ChapterRecord => ({
	id: key(id),
	volumeId: key(volumeId),
	seriesId: key(seriesId),
	libraryId: key(1),
	number: String(id),
	title: '',
	pages: 10,
	format: 'image',
	fetchedAt: 1,
	sortOrder
});
const ref = (chapterId: number, volumeId: number, seriesId = 1): ChapterRef => ({
	chapterKey: key(chapterId),
	volumeKey: key(volumeId),
	seriesKey: key(seriesId)
});
const item = (
	list: number,
	order: number,
	chapterId: number,
	extra: Partial<ReadingListItemRecord> = {}
): ReadingListItemRecord => ({
	readingListId: key(list),
	order,
	itemId: `i${order}`,
	chapterId: key(chapterId),
	volumeId: key(chapterId + 1000),
	seriesId: key(chapterId < 200 ? 1 : 2),
	libraryId: key(1),
	seriesName: 'S',
	title: '',
	pagesTotal: 10,
	...extra
});
const download = (chapterId: number): DownloadRecord => ({
	chapterId: key(chapterId),
	seriesId: key(1),
	volumeId: key(11),
	libraryId: key(1),
	kind: 'image',
	state: 'complete',
	unitsTotal: 10,
	unitsDone: 10,
	bytes: 1,
	createdAt: 1,
	completedAt: 1,
	lastReadAt: null,
	pinned: false,
	origin: 'manual',
	error: null
});

const series: ReadingContext = { kind: 'series', seriesKey: key(1) };
const list: ReadingContext = { kind: 'list', readingListKey: key(7) };

/** Quelle, deren Nachbarabfragen sich steuern lassen. */
function scripted(
	overrides: Partial<Pick<ContentSource, 'adjacentChapter' | 'adjacentReadingListChapter'>> = {}
): ContentSource {
	return { ...createFakeSource({ id: 'kavita' }), ...overrides };
}

describe('Kontext in der Adresse', () => {
	it('liest ?list= und fällt sonst auf die Serie zurück', () => {
		expect(contextFromSearch('?list=kavita:7', key(1))).toEqual(list);
		expect(contextFromSearch(new URLSearchParams(), key(1))).toEqual(series);
		expect(contextFromSearch('?x=1', key(1))).toEqual(series);
	});

	it('schreibt Listen in die Adresse, Serien nicht', () => {
		expect(readerParams(list)).toBe('list=kavita%3A7');
		expect(readerParams(series)).toBe('');
		expect(readerParams(list, { atEnd: true })).toBe('list=kavita%3A7&at=end');
		expect(readerParams(series, { atEnd: true })).toBe('at=end');
		expect(contextFromSearch(readerParams(list), key(1))).toEqual(list);
		expect(contextFromSearch(`?${readerParams(list, { atEnd: true })}`, key(1))).toEqual(list);
	});
});

describe('Lokale Serienreihenfolge', () => {
	it('ordnet Bände nach Nummer, Bände ohne Nummer zuletzt, Kapitel nach sortOrder', () => {
		const ordered = orderSeriesChapters(
			[volume(12, 2), volume(99, null), volume(11, 1)],
			[chapter(3, 12, 0), chapter(9, 99, 0), chapter(2, 11, 1), chapter(1, 11, 0)]
		);
		expect(ordered.map((c) => c.id)).toEqual([key(1), key(2), key(3), key(9)]);
	});

	it('ordnet Kapitel mit unbekanntem Band ans Ende', () => {
		const ordered = orderSeriesChapters([volume(11, 1)], [chapter(5, 77, 0), chapter(1, 11, 0)]);
		expect(ordered.map((c) => c.id)).toEqual([key(1), key(5)]);
	});
});

describe('Nachbarn in der Serie, online (A-22, A-23)', () => {
	const online = () => true;

	it('fragt die Quelle und liefert gefundenes Kapitel', async () => {
		const adjacentChapter = vi.fn(async () => key(102));
		const service = createReadingContextService({
			source: scripted({ adjacentChapter }),
			repos,
			isOnline: online
		});
		expect(await service.neighbor(series, ref(101, 11), 'next')).toEqual({
			status: 'found',
			chapterKey: key(102)
		});
		expect(adjacentChapter).toHaveBeenCalledWith(
			expect.objectContaining({
				direction: 'next',
				seriesKey: key(1),
				volumeKey: key(11),
				chapterKey: key(101)
			})
		);
	});

	it('meldet "none" an der Seriengrenze (Quelle liefert null)', async () => {
		const service = createReadingContextService({
			source: scripted({ adjacentChapter: async () => null }),
			repos,
			isOnline: online
		});
		expect(await service.neighbor(series, ref(101, 11), 'prev')).toEqual({ status: 'none' });
	});

	it('wechselt über Bandgrenzen, weil die Quelle die Serie als Ganzes ordnet', async () => {
		const service = createReadingContextService({
			source: scripted({
				adjacentChapter: async (r) => (r.chapterKey === key(2) ? key(3) : null)
			}),
			repos,
			isOnline: online
		});
		// Kapitel 2 ist das letzte in Band 11, Kapitel 3 das erste in Band 12
		expect(await service.neighbor(series, ref(2, 11), 'next')).toEqual({
			status: 'found',
			chapterKey: key(3)
		});
	});

	it('gegen den Mock-Kavita: am Serienrand "none"', async () => {
		const source = createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY });
		const service = createReadingContextService({ source, repos, isOnline: online });
		expect(await service.neighbor(series, ref(101, 11), 'next')).toEqual({ status: 'none' });
		expect(await service.neighbor(series, ref(101, 11), 'prev')).toEqual({ status: 'none' });
	});

	it('reicht Abbruch an den Aufrufer weiter', async () => {
		const abort = new DOMException('abgebrochen', 'AbortError');
		const service = createReadingContextService({
			source: scripted({
				adjacentChapter: async () => {
					throw abort;
				}
			}),
			repos,
			isOnline: online
		});
		await expect(service.neighbor(series, ref(1, 11), 'next')).rejects.toBe(abort);
	});
});

describe('Nachbarn in der Serie, Rückfall auf den lokalen Spiegel', () => {
	beforeEach(async () => {
		await repos.volumes.replaceForSeries(
			key(1),
			[volume(11, 1), volume(12, 2)],
			[chapter(1, 11, 0), chapter(2, 11, 1), chapter(3, 12, 0)]
		);
	});

	const failing = (error: unknown) =>
		scripted({
			adjacentChapter: async () => {
				throw error;
			}
		});

	it('ordnet ohne Quelle lokal; nur Heruntergeladenes ist erreichbar', async () => {
		const service = createReadingContextService({ source: undefined, repos, isOnline: () => true });
		expect(await service.neighbor(series, ref(2, 11), 'next')).toEqual({
			status: 'unavailable',
			chapterKey: key(3)
		});
		await repos.downloads.put(download(3));
		expect(await service.neighbor(series, ref(2, 11), 'next')).toEqual({
			status: 'found',
			chapterKey: key(3)
		});
	});

	it('fällt bei Netzfehler (OfflineError) auf lokale Ordnung mit Download-Prüfung zurück', async () => {
		const service = createReadingContextService({
			source: failing(new OfflineError('/x')),
			repos,
			isOnline: () => true
		});
		expect(await service.neighbor(series, ref(1, 11), 'next')).toEqual({
			status: 'unavailable',
			chapterKey: key(2)
		});
		await repos.downloads.put(download(2));
		expect(await service.neighbor(series, ref(1, 11), 'next')).toMatchObject({ status: 'found' });
	});

	it('fällt bei einem anderen Fehler der Quelle lokal zurück, ohne Download zu verlangen', async () => {
		const service = createReadingContextService({
			source: failing(new ServerError('kaputt')),
			repos,
			isOnline: () => true
		});
		expect(await service.neighbor(series, ref(1, 11), 'next')).toEqual({
			status: 'found',
			chapterKey: key(2)
		});
	});

	it('findet den Vorgänger über die Bandgrenze und meldet Anfang und Ende als "none"', async () => {
		await repos.downloads.put(download(2));
		const service = createReadingContextService({
			source: undefined,
			repos,
			isOnline: () => false
		});
		expect(await service.neighbor(series, ref(3, 12), 'prev')).toEqual({
			status: 'found',
			chapterKey: key(2)
		});
		expect(await service.neighbor(series, ref(1, 11), 'prev')).toEqual({ status: 'none' });
		expect(await service.neighbor(series, ref(3, 12), 'next')).toEqual({ status: 'none' });
	});

	it('meldet "unknown", wenn das Kapitel nicht im Spiegel steht', async () => {
		const service = createReadingContextService({
			source: undefined,
			repos,
			isOnline: () => false
		});
		expect(await service.neighbor(series, ref(500, 11), 'next')).toEqual({ status: 'unknown' });
	});

	it('benutzt nach der Rückkehr des Netzes wieder die Quelle', async () => {
		let online = false;
		const adjacentChapter = vi.fn(async () => key(3));
		const service = createReadingContextService({
			source: scripted({ adjacentChapter }),
			repos,
			isOnline: () => online
		});
		await service.neighbor(series, ref(1, 11), 'next');
		expect(adjacentChapter).not.toHaveBeenCalled();
		online = true;
		expect(await service.neighbor(series, ref(1, 11), 'next')).toEqual({
			status: 'found',
			chapterKey: key(3)
		});
	});
});

describe('Nachbarn in der Leseliste (A-39, A-40)', () => {
	beforeEach(async () => {
		// Liste über zwei Serien: Kapitel 101 (Serie 1), 102 (Serie 1), 201 (Serie 2)
		await repos.readingLists.replaceItems(key(7), [
			item(7, 0, 101),
			item(7, 1, 201),
			item(7, 2, 102)
		]);
	});

	it('online: fragt die Liste, nicht die Serie, und wechselt über Seriengrenzen', async () => {
		const adjacentReadingListChapter = vi.fn(async () => key(201));
		const adjacentChapter = vi.fn(async () => key(102));
		const service = createReadingContextService({
			source: scripted({ adjacentReadingListChapter, adjacentChapter }),
			repos,
			isOnline: () => true
		});
		expect(await service.neighbor(list, ref(101, 11), 'next')).toEqual({
			status: 'found',
			chapterKey: key(201)
		});
		expect(adjacentChapter).not.toHaveBeenCalled();
		expect(adjacentReadingListChapter).toHaveBeenCalledWith(
			expect.objectContaining({
				direction: 'next',
				readingListKey: key(7),
				chapterKey: key(101)
			})
		);
	});

	it('online gegen den Mock-Kavita: Listenanfang und -ende liefern "none"', async () => {
		const source = createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY });
		const lists = await source.readingLists({ pageNumber: 1, pageSize: 20 });
		const readingListKey = lists.items[0]!.key;
		const entries = await source.readingListItems(readingListKey);
		const context: ReadingContext = { kind: 'list', readingListKey };
		const service = createReadingContextService({ source, repos, isOnline: () => true });
		const first = entries[0]!;
		const last = entries.at(-1)!;
		const at = (e: typeof first): ChapterRef => ({
			chapterKey: e.chapterKey,
			volumeKey: e.volumeKey,
			seriesKey: e.seriesKey
		});
		expect(await service.neighbor(context, at(first), 'prev')).toEqual({ status: 'none' });
		expect(await service.neighbor(context, at(last), 'next')).toEqual({ status: 'none' });
		expect(await service.neighbor(context, at(first), 'next')).toEqual({
			status: 'found',
			chapterKey: entries[1]!.chapterKey
		});
	});

	it('offline: folgt readingListItems, auch über Seriengrenzen, nur zu Heruntergeladenem', async () => {
		const service = createReadingContextService({
			source: undefined,
			repos,
			isOnline: () => false
		});
		expect(await service.neighbor(list, ref(101, 11), 'next')).toEqual({
			status: 'unavailable',
			chapterKey: key(201)
		});
		await repos.downloads.put(download(201));
		expect(await service.neighbor(list, ref(101, 11), 'next')).toEqual({
			status: 'found',
			chapterKey: key(201)
		});
		await repos.downloads.put(download(102));
		expect(await service.neighbor(list, ref(201, 1011, 2), 'next')).toEqual({
			status: 'found',
			chapterKey: key(102)
		});
	});

	it('offline: Listenanfang und Listenende sind "none"', async () => {
		const service = createReadingContextService({
			source: undefined,
			repos,
			isOnline: () => false
		});
		expect(await service.neighbor(list, ref(101, 11), 'prev')).toEqual({ status: 'none' });
		expect(await service.neighbor(list, ref(102, 11), 'next')).toEqual({ status: 'none' });
	});

	it('offline: Kapitel, das nicht in der Liste steht, ist "unknown"', async () => {
		const service = createReadingContextService({
			source: undefined,
			repos,
			isOnline: () => false
		});
		expect(await service.neighbor(list, ref(999, 11), 'next')).toEqual({ status: 'unknown' });
	});

	it('Netzfehler mitten im Lesen: Rückfall auf die gespiegelte Liste', async () => {
		const service = createReadingContextService({
			source: scripted({
				adjacentReadingListChapter: async () => {
					throw new OfflineError('/x');
				}
			}),
			repos,
			isOnline: () => true
		});
		expect(await service.neighbor(list, ref(201, 1011, 2), 'prev')).toEqual({
			status: 'unavailable',
			chapterKey: key(101)
		});
	});
});

describe('Position "Eintrag n von m"', () => {
	it('zählt ab 1 in Listenreihenfolge', async () => {
		await repos.readingLists.replaceItems(key(7), [
			item(7, 0, 101),
			item(7, 1, 201),
			item(7, 2, 102)
		]);
		const service = createReadingContextService({
			source: undefined,
			repos,
			isOnline: () => false
		});
		expect(await service.position(list, key(101))).toEqual({ index: 1, total: 3 });
		expect(await service.position(list, key(102))).toEqual({ index: 3, total: 3 });
	});

	it('ist null in Serien und für Kapitel außerhalb der Liste', async () => {
		await repos.readingLists.replaceItems(key(7), [item(7, 0, 101)]);
		const service = createReadingContextService({
			source: undefined,
			repos,
			isOnline: () => false
		});
		expect(await service.position(series, key(101))).toBeNull();
		expect(await service.position(list, key(5))).toBeNull();
	});

	it('holt eine noch nicht gespiegelte Liste online bei der Quelle', async () => {
		const source = createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY });
		const readingListKey = (await source.readingLists({ pageNumber: 1, pageSize: 5 })).items[0]!
			.key;
		const entries = await source.readingListItems(readingListKey);
		const service = createReadingContextService({ source, repos, isOnline: () => true });
		expect(
			await service.position({ kind: 'list', readingListKey }, entries[1]!.chapterKey)
		).toEqual({ index: 2, total: entries.length });
	});
});

describe('Erster nicht fertig gelesener Eintrag (FR-110)', () => {
	const items = [
		item(7, 0, 101, { pagesRead: 10 }),
		item(7, 1, 201, { pagesRead: 4 }),
		item(7, 2, 102, { pagesRead: 0 })
	];

	it('überspringt gelesene und nimmt den ersten angefangenen', () => {
		expect(firstUnfinishedEntry(items, new Map())?.chapterId).toBe(key(201));
	});

	it('ordnet nach Listenposition, nicht nach Eingabereihenfolge', () => {
		expect(firstUnfinishedEntry([...items].reverse(), new Map())?.chapterId).toBe(key(201));
	});

	it('bevorzugt lokalen Lesestand mit dirty-Markierung vor dem Serverstand', () => {
		const local = new Map<string, Pick<ProgressRecord, 'pageNum' | 'dirty'>>([
			[key(201), { pageNum: 10, dirty: true }]
		]);
		expect(firstUnfinishedEntry(items, local)?.chapterId).toBe(key(102));
	});

	it('liefert undefined, wenn alles gelesen ist', () => {
		const done = items.map((i) => ({ ...i, pagesRead: i.pagesTotal }));
		expect(firstUnfinishedEntry(done, new Map())).toBeUndefined();
	});

	it('liest Einträge und Lesestand aus dem Spiegel', async () => {
		await repos.readingLists.replaceItems(key(7), items);
		await repos.progress.put({
			chapterId: key(201),
			seriesId: key(2),
			volumeId: key(1011),
			libraryId: key(1),
			pageNum: 10,
			bookScrollId: null,
			updatedAtLocal: 1,
			serverLastModifiedUtc: null,
			dirty: true
		});
		const service = createReadingContextService({
			source: undefined,
			repos,
			isOnline: () => false
		});
		expect((await service.firstUnfinished(key(7)))?.chapterId).toBe(key(102));
		expect(await service.firstUnfinished(key(8))).toBeUndefined();
	});
});
