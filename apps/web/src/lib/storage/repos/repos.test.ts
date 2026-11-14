import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReaderDb } from '../db.ts';
import type { ChapterRecord, DownloadRecord, SeriesRecord } from '../schema.ts';
import { createRepos, type Repos } from './index.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;

beforeEach(() => {
	db = new ReaderDb(`repos-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const series = (id: number, extra: Partial<SeriesRecord> = {}): SeriesRecord => ({
	id: `kavita:${id}`,
	libraryId: 'kavita:1',
	name: `Serie ${id}`,
	format: 'image',
	pages: 10,
	pagesRead: 0,
	coverKey: null,
	fetchedAt: 1,
	...extra
});

const chapter = (id: number, seriesId: number, volumeId: number): ChapterRecord => ({
	id: `kavita:${id}`,
	volumeId: `kavita:${volumeId}`,
	seriesId: `kavita:${seriesId}`,
	libraryId: 'kavita:1',
	number: String(id),
	title: '',
	pages: 20,
	format: 'image',
	fetchedAt: 1
});

const download = (chapterId: string, extra: Partial<DownloadRecord> = {}): DownloadRecord => ({
	chapterId,
	seriesId: 'kavita:1',
	volumeId: 'kavita:11',
	libraryId: 'kavita:1',
	kind: 'image',
	state: 'queued',
	unitsTotal: 10,
	unitsDone: 0,
	bytes: 0,
	createdAt: 1,
	completedAt: null,
	lastReadAt: null,
	pinned: false,
	origin: 'manual',
	error: null,
	...extra
});

describe('auth und sources', () => {
	it('speichert genau einen Auth-Datensatz und löscht ihn wieder', async () => {
		expect(await repos.auth.key()).toBeUndefined();
		await repos.auth.save({
			authKey: 'k',
			username: 'u',
			kavitaVersion: '0.9.1',
			keyExpiresAt: null,
			validatedAt: 1
		});
		await repos.auth.save({
			authKey: 'k2',
			username: 'u',
			kavitaVersion: '0.9.1',
			keyExpiresAt: null,
			validatedAt: 2
		});
		expect(await db.auth.count()).toBe(1);
		expect(await repos.auth.key()).toBe('k2');
		await repos.auth.clear();
		expect(await repos.auth.get()).toBeUndefined();
	});

	it('entfernt mit der Quelle auch ihren Katalog-Cache', async () => {
		await repos.sources.put({
			id: 'kavita',
			kind: 'kavita',
			name: 'K',
			proxyPrefix: '/api',
			catalogPath: '/api/',
			authKind: 'authkey',
			credential: null,
			capabilities: {
				progressSync: true,
				pageDimensions: true,
				search: true,
				pageStreaming: true,
				fileDownload: false,
				readingLists: true,
				epub: false,
				thumbnails: false,
				bookmarks: false,
				markRead: false,
				collections: false
			},
			addedAt: 1
		});
		await repos.catalogCache.put({ sourceId: 'kavita', url: '/x', feed: '<feed/>', fetchedAt: 1 });
		await repos.catalogCache.put({ sourceId: 'other', url: '/x', feed: '<feed/>', fetchedAt: 1 });
		await repos.sources.remove('kavita');
		expect(await repos.sources.get('kavita')).toBeUndefined();
		expect(await repos.catalogCache.get('kavita', '/x')).toBeUndefined();
		expect(await repos.catalogCache.get('other', '/x')).toBeDefined();
	});
});

describe('Katalog-Spiegel', () => {
	it('ersetzt Bibliotheken nur der eigenen Quelle', async () => {
		await repos.libraries.replaceForSource('kavita', [
			{ id: 'kavita:1', name: 'Alt', type: 'manga', fetchedAt: 1 },
			{ id: 'kavita:2', name: 'Weg', type: 'comic', fetchedAt: 1 }
		]);
		await db.libraries.put({ id: 'other:1', name: 'Fremd', type: 'book', fetchedAt: 1 });
		await repos.libraries.replaceForSource('kavita', [
			{ id: 'kavita:1', name: 'Neu', type: 'manga', fetchedAt: 2 }
		]);
		// Sortiert nach Name: "Fremd" vor "Neu"; "Weg" (kavita:2) ist verschwunden.
		expect((await repos.libraries.list()).map((l) => l.id)).toEqual(['other:1', 'kavita:1']);
		expect((await repos.libraries.get('kavita:1'))?.name).toBe('Neu');
	});

	it('sucht Serien offline nach Teilzeichenfolge ohne Rücksicht auf Groß-/Kleinschreibung', async () => {
		await repos.series.putMany([
			series(1, { name: 'Dragon Quest' }),
			series(2, { name: 'Quest für Anfänger' }),
			series(3, { name: 'Anderes' })
		]);
		expect((await repos.series.searchByName('QUEST')).map((s) => s.id).sort()).toEqual([
			'kavita:1',
			'kavita:2'
		]);
		expect(await repos.series.searchByName('  ')).toEqual([]);
		expect((await repos.series.byLibrary('kavita:1')).map((s) => s.name)).toEqual([
			'Anderes',
			'Dragon Quest',
			'Quest für Anfänger'
		]);
	});

	it('ersetzt Bände und Kapitel einer Serie atomar', async () => {
		await repos.volumes.replaceForSeries(
			'kavita:1',
			[{ id: 'kavita:11', seriesId: 'kavita:1', number: 1, name: '1', fetchedAt: 1 }],
			[chapter(101, 1, 11), chapter(102, 1, 11)]
		);
		await repos.chapters.putMany([chapter(201, 2, 21)]); // andere Serie bleibt
		await repos.volumes.replaceForSeries(
			'kavita:1',
			[{ id: 'kavita:11', seriesId: 'kavita:1', number: 1, name: '1', fetchedAt: 2 }],
			[chapter(101, 1, 11)]
		);
		expect((await repos.chapters.bySeries('kavita:1')).map((c) => c.id)).toEqual(['kavita:101']);
		expect((await repos.chapters.bySeries('kavita:2')).map((c) => c.id)).toEqual(['kavita:201']);
		expect(await repos.chapters.byVolume('kavita:11')).toHaveLength(1);
	});

	it('hält Leselisten samt Einträgen in Reihenfolge und räumt veraltete ab', async () => {
		const item = (list: string, order: number, chapterId: string) => ({
			readingListId: list,
			order,
			itemId: `${order}`,
			chapterId,
			volumeId: 'kavita:11',
			seriesId: 'kavita:1',
			libraryId: 'kavita:1',
			seriesName: 'S',
			title: `T${order}`,
			pagesTotal: 10
		});
		await repos.readingLists.putLists([
			{
				id: 'kavita:1',
				title: 'A',
				summary: '',
				itemCount: 2,
				promoted: false,
				coverKey: null,
				fetchedAt: 1
			},
			{
				id: 'kavita:2',
				title: 'B',
				summary: '',
				itemCount: 1,
				promoted: false,
				coverKey: null,
				fetchedAt: 1
			}
		]);
		await repos.readingLists.replaceItems('kavita:1', [
			item('kavita:1', 1, 'kavita:102'),
			item('kavita:1', 0, 'kavita:101')
		]);
		await repos.readingLists.replaceItems('kavita:2', [item('kavita:2', 0, 'kavita:101')]);
		expect((await repos.readingLists.items('kavita:1')).map((i) => i.order)).toEqual([0, 1]);
		expect(await repos.readingLists.itemsForChapter('kavita:101')).toHaveLength(2);

		await repos.readingLists.prune('kavita', new Set(['kavita:2']));
		expect((await repos.readingLists.list()).map((l) => l.id)).toEqual(['kavita:2']);
		expect(await repos.readingLists.items('kavita:1')).toEqual([]);
		expect(await repos.readingLists.items('kavita:2')).toHaveLength(1);
	});
});

describe('Downloads', () => {
	it('findet vollständige Downloads und summiert den Speicher', async () => {
		await repos.downloads.put(download('kavita:1', { state: 'complete', bytes: 100 }));
		await repos.downloads.put(download('kavita:2', { state: 'running', bytes: 40 }));
		expect((await repos.downloads.complete()).map((d) => d.chapterId)).toEqual(['kavita:1']);
		expect(await repos.downloads.isComplete('kavita:1')).toBe(true);
		expect(await repos.downloads.isComplete('kavita:2')).toBe(false);
		expect(await repos.downloads.totalBytes()).toBe(140);
	});

	it('entfernt mit dem Download auch Seiten und EPUB-Ressourcen', async () => {
		await repos.downloads.put(download('kavita:1'));
		await repos.pages.putMany(
			[0, 1].map((page) => ({
				chapterId: 'kavita:1',
				page,
				path: `p${page}`,
				bytes: 1,
				mime: 'image/png',
				width: 1,
				height: 1,
				isWide: false
			}))
		);
		await repos.epubResources.put({
			chapterId: 'kavita:1',
			file: 'a.css',
			path: 'x',
			bytes: 1,
			mime: 'text/css'
		});
		await repos.pages.put({
			chapterId: 'kavita:2',
			page: 0,
			path: 'q',
			bytes: 1,
			mime: 'image/png',
			width: null,
			height: null,
			isWide: false
		});
		await repos.downloads.remove('kavita:1');
		expect(await repos.downloads.get('kavita:1')).toBeUndefined();
		expect(await repos.pages.countByChapter('kavita:1')).toBe(0);
		expect(await repos.epubResources.byChapter('kavita:1')).toEqual([]);
		expect(await repos.pages.countByChapter('kavita:2')).toBe(1);
	});
});

describe('Lesestand und Ausgangskorb', () => {
	it('merkt dirty-Stände und setzt sie zurück', async () => {
		const base = {
			seriesId: 'kavita:1',
			volumeId: 'kavita:11',
			libraryId: 'kavita:1',
			bookScrollId: null,
			updatedAtLocal: 1,
			serverLastModifiedUtc: null
		};
		await repos.progress.put({ ...base, chapterId: 'kavita:101', pageNum: 4, dirty: true });
		await repos.progress.put({ ...base, chapterId: 'kavita:102', pageNum: 1, dirty: false });
		expect((await repos.progress.dirty()).map((p) => p.chapterId)).toEqual(['kavita:101']);
		await repos.progress.clearDirty('kavita:101', '2026-01-01T00:00:00Z');
		expect(await repos.progress.dirty()).toEqual([]);
		expect((await repos.progress.get('kavita:101'))?.serverLastModifiedUtc).toBe(
			'2026-01-01T00:00:00Z'
		);
	});

	it('liefert fällige Einträge in Reihenfolge und plant Wiederholungen', async () => {
		const first = await repos.outbox.add(
			{ kind: 'progress', chapterId: 'kavita:1', payload: 1 },
			100
		);
		const second = await repos.outbox.add(
			{ kind: 'mark-read', chapterId: 'kavita:2', payload: 2 },
			100
		);
		await repos.outbox.add({ kind: 'progress', chapterId: 'kavita:3', payload: 3 }, 500);
		expect((await repos.outbox.due(200)).map((e) => e.id)).toEqual([first, second]);
		await repos.outbox.recordFailure(first, 'offline', 900);
		const entry = await repos.outbox.get(first);
		expect(entry).toMatchObject({ attempts: 1, lastError: 'offline', nextAttemptAt: 900 });
		expect((await repos.outbox.due(200)).map((e) => e.id)).toEqual([second]);
		expect(await repos.outbox.byKind('progress')).toHaveLength(2);
		expect(await repos.outbox.byChapter('kavita:2')).toHaveLength(1);
		await repos.outbox.remove(second);
		expect(await repos.outbox.count()).toBe(2);
	});

	it('hält je Kapitel höchstens einen offenen progress-Eintrag (putProgress)', async () => {
		const first = await repos.outbox.putProgress('kavita:1', { pageNum: 3 }, 100);
		await repos.outbox.recordFailure(first, 'offline', 900);
		const again = await repos.outbox.putProgress('kavita:1', { pageNum: 7 }, 200);
		expect(again).toBe(first);
		expect(await repos.outbox.byChapter('kavita:1')).toEqual([
			expect.objectContaining({
				kind: 'progress',
				payload: { pageNum: 7 },
				attempts: 0,
				lastError: null,
				nextAttemptAt: 200,
				createdAt: 100
			})
		]);
		// Andere Kapitel und andere Arten bleiben unberührt
		await repos.outbox.add({ kind: 'mark-read', chapterId: 'kavita:1', payload: 1 });
		await repos.outbox.putProgress('kavita:2', { pageNum: 1 }, 300);
		await repos.outbox.putProgress('kavita:1', { pageNum: 8 }, 400);
		expect(await repos.outbox.byKind('progress')).toHaveLength(2);
		expect(await repos.outbox.byKind('mark-read')).toHaveLength(1);
	});
});

describe('Einstellungen, Regeln, Protokoll', () => {
	it('speichert Einstellungen und Leseeinstellungen je Bereich', async () => {
		expect(await repos.settings.get('theme')).toBeUndefined();
		await repos.settings.set('theme', 'dark');
		expect(await repos.settings.get<string>('theme')).toBe('dark');
		await repos.readerPrefs.put({ scope: 'global', prefs: { fit: 'width' } });
		await repos.readerPrefs.put({ scope: 'series:kavita:1', prefs: { fit: 'height' } });
		expect((await repos.readerPrefs.get('series:kavita:1'))?.prefs).toEqual({ fit: 'height' });
		expect(await repos.readerPrefs.list()).toHaveLength(2);
	});

	it('verwaltet Download-Regeln je Serie oder Leseliste', async () => {
		const a = await repos.downloadRules.add({
			seriesId: 'kavita:1',
			keepNextUnread: 3,
			deleteAfterRead: true,
			enabled: true
		});
		await repos.downloadRules.add({
			readingListId: 'kavita:9',
			keepNextUnread: 1,
			deleteAfterRead: false,
			enabled: true
		});
		expect(await repos.downloadRules.forSeries('kavita:1')).toHaveLength(1);
		expect(await repos.downloadRules.forReadingList('kavita:9')).toHaveLength(1);
		await repos.downloadRules.update(a, { enabled: false });
		expect((await repos.downloadRules.get(a))?.enabled).toBe(false);
	});

	it('kürzt das Protokoll auf die neuesten Einträge', async () => {
		for (let i = 0; i < 10; i++) await repos.log.add('info', 'test', `m${i}`, undefined, i);
		await repos.log.trim(3);
		expect((await repos.log.recent()).map((l) => l.message)).toEqual(['m9', 'm8', 'm7']);
	});

	it('speichert Übersetzungen und Glossare unter zusammengesetzten Schlüsseln', async () => {
		await repos.translations.put({
			chapterId: 'kavita:1',
			page: 0,
			targetLang: 'de',
			blocks: [],
			fullPage: false,
			provider: 'p',
			model: 'm',
			createdAt: 1
		});
		await repos.translations.put({
			chapterId: 'kavita:1',
			page: 0,
			targetLang: 'en',
			blocks: [],
			fullPage: false,
			provider: 'p',
			model: 'm',
			createdAt: 1
		});
		expect(await repos.translations.byChapter('kavita:1')).toHaveLength(2);
		expect((await repos.translations.get('kavita:1', 0, 'en'))?.targetLang).toBe('en');
		await repos.glossaries.put({
			seriesId: 'kavita:1',
			targetLang: 'de',
			entries: [{ source: 'a', target: 'b' }],
			updatedAt: 1
		});
		expect((await repos.glossaries.get('kavita:1', 'de'))?.entries).toHaveLength(1);
	});
});
