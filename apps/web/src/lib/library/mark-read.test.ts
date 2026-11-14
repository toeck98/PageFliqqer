import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource, MarkReadRequest } from '#lib/sources/types.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { ChapterRecord } from '#lib/storage/schema.ts';
import { SyncEngine } from '#lib/sync/engine.ts';
import { ServerClock } from '#lib/sync/clock.ts';
import { isMarkReadPayload } from '#lib/sync/actions.ts';
import { applyLocalReadState, chaptersFor, isFullyRead, markRead } from './mark-read.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(async () => {
	db = new ReaderDb(`markread-${n++}`);
	repos = createRepos(db);
	await seed();
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const chapter = (id: number, volume: number, series = 1, pagesRead = 0): ChapterRecord => ({
	id: `kavita:${id}`,
	volumeId: `kavita:${volume}`,
	seriesId: `kavita:${series}`,
	libraryId: 'kavita:1',
	number: String(id),
	title: `K${id}`,
	pages: 10,
	pagesRead,
	format: 'image',
	fetchedAt: 1
});

async function seed() {
	await repos.series.putMany([
		{
			id: 'kavita:1',
			libraryId: 'kavita:1',
			name: 'Serie 1',
			format: 'image',
			pages: 30,
			pagesRead: 5,
			coverKey: null,
			fetchedAt: 1
		}
	]);
	await repos.chapters.putMany([chapter(101, 11, 1, 5), chapter(102, 11), chapter(103, 12)]);
	await repos.readingLists.putLists([
		{
			id: 'kavita:1',
			title: 'Liste',
			summary: '',
			itemCount: 1,
			promoted: false,
			coverKey: null,
			fetchedAt: 1
		}
	]);
	await repos.readingLists.replaceItems('kavita:1', [
		{
			readingListId: 'kavita:1',
			order: 0,
			itemId: '1',
			chapterId: 'kavita:101',
			volumeId: 'kavita:11',
			seriesId: 'kavita:1',
			libraryId: 'kavita:1',
			seriesName: 'Serie 1',
			title: 'K101',
			pagesTotal: 10,
			pagesRead: 5
		}
	]);
}

const request = (scope: MarkReadRequest['scope'], key: string, read: boolean): MarkReadRequest => ({
	scope,
	key,
	seriesKey: 'kavita:1',
	read
});

describe('Gelesen-Status ändern (FR-611)', () => {
	it('findet die betroffenen Kapitel je Ebene', async () => {
		expect(
			(await chaptersFor(repos, { scope: 'chapter', key: 'kavita:102' })).map((c) => c.id)
		).toEqual(['kavita:102']);
		expect(
			(await chaptersFor(repos, { scope: 'volume', key: 'kavita:11' })).map((c) => c.id).sort()
		).toEqual(['kavita:101', 'kavita:102']);
		expect(await chaptersFor(repos, { scope: 'series', key: 'kavita:1' })).toHaveLength(3);
		expect(await chaptersFor(repos, { scope: 'chapter', key: 'kavita:999' })).toEqual([]);
	});

	it('markiert ein Kapitel lokal sofort als gelesen und reiht einen Eintrag ein', async () => {
		const result = await markRead(repos, request('chapter', 'kavita:102', true), 1000);
		expect(result.chapters).toBe(1);
		expect((await repos.chapters.get('kavita:102'))?.pagesRead).toBe(10);
		expect(await repos.progress.get('kavita:102')).toMatchObject({
			pageNum: 10,
			dirty: false,
			updatedAtLocal: 1000
		});
		const [entry] = await repos.outbox.byKind('mark-read');
		expect(entry).toMatchObject({ kind: 'mark-read', chapterId: 'kavita:102' });
		expect(isMarkReadPayload(entry?.payload)).toBe(true);
	});

	it('markiert einen Band, die Serie und die Listeneinträge', async () => {
		await markRead(repos, request('volume', 'kavita:11', true), 1000);
		expect((await repos.chapters.get('kavita:101'))?.pagesRead).toBe(10);
		expect((await repos.chapters.get('kavita:103'))?.pagesRead).toBe(0);
		expect((await repos.series.get('kavita:1'))?.pagesRead).toBe(20);
		expect((await repos.readingLists.items('kavita:1'))[0]?.pagesRead).toBe(10);
	});

	it('markiert als ungelesen und setzt Seiten und Serie zurück', async () => {
		await markRead(repos, request('series', 'kavita:1', false), 1000);
		expect((await repos.chapters.bySeries('kavita:1')).every((c) => c.pagesRead === 0)).toBe(true);
		expect((await repos.series.get('kavita:1'))?.pagesRead).toBe(0);
		expect((await repos.progress.get('kavita:101'))?.pageNum).toBe(0);
		expect((await repos.readingLists.items('kavita:1'))[0]?.pagesRead).toBe(0);
	});

	it('verwirft einen wartenden Lesestand des Kapitels', async () => {
		await repos.outbox.putProgress('kavita:102', { pageNum: 3 }, 500);
		await markRead(repos, request('chapter', 'kavita:102', true), 1000);
		expect(await repos.outbox.byKind('progress')).toEqual([]);
	});

	it('ein neuer Eintrag ersetzt ältere, die er abdeckt', async () => {
		await markRead(repos, request('chapter', 'kavita:102', true), 1000);
		await markRead(repos, request('chapter', 'kavita:101', true), 1100);
		await markRead(repos, request('volume', 'kavita:11', false), 1200);
		const entries = await repos.outbox.byKind('mark-read');
		expect(entries).toHaveLength(1);
		expect(entries[0]?.payload).toMatchObject({ scope: 'volume', read: false });
	});

	it('ein später gesetzter Teil bleibt neben dem früheren Ganzen bestehen', async () => {
		await markRead(repos, request('series', 'kavita:1', true), 1000);
		await markRead(repos, request('chapter', 'kavita:102', false), 1100);
		const entries = await repos.outbox.byKind('mark-read');
		expect(entries.map((e) => (e.payload as { scope: string }).scope)).toEqual([
			'series',
			'chapter'
		]);
	});

	it('legt auch ohne lokal bekannte Kapitel einen Eintrag an', async () => {
		const result = await markRead(repos, request('series', 'kavita:77', true), 1000);
		expect(result.chapters).toBe(0);
		const [entry] = await repos.outbox.byKind('mark-read');
		expect(entry).toMatchObject({ chapterId: 'kavita:77' });
	});

	it('erkennt vollständig gelesene Mengen', () => {
		expect(isFullyRead([{ pages: 10, pagesRead: 10 }])).toBe(true);
		expect(isFullyRead([{ pages: 10, pagesRead: 10 }, { pages: 5 }])).toBe(false);
		expect(isFullyRead([])).toBe(false);
	});

	it('applyLocalReadState ohne Kapitel tut nichts', async () => {
		await expect(applyLocalReadState(repos, [], true, 1)).resolves.toBeUndefined();
	});
});

describe('Senden über die Outbox (FR-611: nach dem Sync in Kavita sichtbar)', () => {
	function engineWith(source: ContentSource, online = { value: true }) {
		let now = 10_000;
		return new SyncEngine({
			repos,
			sourceFor: () => source,
			clock: new ServerClock(() => now),
			isOnline: () => online.value,
			now: () => now++
		});
	}

	function sourceWithMarkRead() {
		const sent: MarkReadRequest[] = [];
		const source: ContentSource = {
			...createFakeSource({ id: 'kavita', capabilities: { markRead: true } }),
			markRead: vi.fn(async (r: MarkReadRequest) => {
				sent.push(r);
			})
		};
		return { source, sent };
	}

	it('sendet gespeicherte Markierungen beim Abgleich der Reihe nach und leert die Outbox', async () => {
		await markRead(repos, request('series', 'kavita:1', true), 1000);
		await markRead(repos, request('chapter', 'kavita:102', false), 1100);
		const { source, sent } = sourceWithMarkRead();
		const result = await engineWith(source).syncNow();
		expect(result.sent).toBe(2);
		expect(sent.map((s) => [s.scope, s.read])).toEqual([
			['series', true],
			['chapter', false]
		]);
		expect(await repos.outbox.count()).toBe(0);
	});

	it('ohne Netz bleibt alles vorgemerkt und wird später gesendet', async () => {
		await markRead(repos, request('volume', 'kavita:11', true), 1000);
		const { source, sent } = sourceWithMarkRead();
		const online = { value: false };
		const engine = engineWith(source, online);
		expect((await engine.syncNow()).stopped).toBe('offline');
		expect(sent).toEqual([]);
		expect(await repos.outbox.count()).toBe(1);
		online.value = true;
		await engine.syncNow();
		expect(sent).toHaveLength(1);
		expect(await repos.outbox.count()).toBe(0);
	});

	it('merkt einen Fehler der Quelle und versucht es später erneut', async () => {
		await markRead(repos, request('chapter', 'kavita:102', true), 1000);
		const { source } = sourceWithMarkRead();
		(source.markRead as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('503'));
		const engine = engineWith(source);
		const first = await engine.syncNow();
		expect(first.failed).toBe(1);
		const [entry] = await repos.outbox.byKind('mark-read');
		expect(entry).toMatchObject({ attempts: 1, lastError: 'Error' });
		expect((await engine.syncNow()).sent).toBe(1);
		expect(await repos.outbox.count()).toBe(0);
	});

	it('verwirft Einträge, die die Quelle nicht kann', async () => {
		await markRead(repos, request('chapter', 'kavita:102', true), 1000);
		const noMarkRead = createFakeSource({ id: 'kavita' });
		const result = await engineWith(noMarkRead).syncNow();
		expect(result.skipped).toBe(1);
		expect(await repos.outbox.count()).toBe(0);
	});
});
