import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { BookmarkRef, ContentSource } from '#lib/sources/types.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import { ServerClock } from '#lib/sync/clock.ts';
import { SyncEngine } from '#lib/sync/engine.ts';
import {
	bookmarksKey,
	displayPage,
	localBookmarks,
	mergeBookmarks,
	refreshBookmarks,
	setBookmark,
	toggleBookmark
} from './bookmarks.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(() => {
	db = new ReaderDb(`bookmarks-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const ref = (page: number, chapter = 101): BookmarkRef => ({
	chapterKey: `kavita:${chapter}`,
	seriesKey: 'kavita:1',
	volumeKey: 'kavita:11',
	page
});

describe('Lesezeichen setzen und entfernen (FR-605)', () => {
	it('setzt ein Lesezeichen lokal und reiht es in die Outbox ein', async () => {
		expect(await setBookmark(repos, ref(4), true, 1000)).toBe('added');
		expect(await localBookmarks(repos, 'kavita:101')).toEqual([4]);
		const [entry] = await repos.outbox.byKind('bookmark');
		expect(entry).toMatchObject({ kind: 'bookmark', chapterId: 'kavita:101' });
		expect(entry?.payload).toMatchObject({ page: 4, seriesKey: 'kavita:1' });
	});

	it('entfernt ein Lesezeichen lokal und reiht ein unbookmark ein', async () => {
		await repos.settings.set(bookmarksKey('kavita:101'), [4, 9]);
		expect(await setBookmark(repos, ref(4), false, 1000)).toBe('removed');
		expect(await localBookmarks(repos, 'kavita:101')).toEqual([9]);
		expect(await repos.outbox.byKind('unbookmark')).toHaveLength(1);
	});

	it('ändert nichts, wenn der Zustand schon stimmt', async () => {
		expect(await setBookmark(repos, ref(4), false)).toBe('unchanged');
		await setBookmark(repos, ref(4), true);
		expect(await setBookmark(repos, ref(4), true)).toBe('unchanged');
		expect(await repos.outbox.count()).toBe(1);
	});

	it('Setzen und Entfernen vor dem Abgleich heben sich auf', async () => {
		await setBookmark(repos, ref(4), true, 1000);
		await setBookmark(repos, ref(4), false, 1100);
		expect(await repos.outbox.count()).toBe(0);
		expect(await localBookmarks(repos, 'kavita:101')).toEqual([]);
		// Der Schlüssel verschwindet ganz, damit nichts liegen bleibt.
		expect(await repos.settings.get(bookmarksKey('kavita:101'))).toBeUndefined();
	});

	it('Entfernen und erneutes Setzen eines bekannten Lesezeichens hebt sich ebenfalls auf', async () => {
		await repos.settings.set(bookmarksKey('kavita:101'), [4]);
		await setBookmark(repos, ref(4), false, 1000);
		await setBookmark(repos, ref(4), true, 1100);
		expect(await repos.outbox.count()).toBe(0);
		expect(await localBookmarks(repos, 'kavita:101')).toEqual([4]);
	});

	it('trennt Seiten und Kapitel', async () => {
		await setBookmark(repos, ref(4), true);
		await setBookmark(repos, ref(5), true);
		await setBookmark(repos, ref(4, 102), true);
		await setBookmark(repos, ref(4), false);
		expect(await localBookmarks(repos, 'kavita:101')).toEqual([5]);
		expect(await localBookmarks(repos, 'kavita:102')).toEqual([4]);
		expect(await repos.outbox.count()).toBe(2);
	});

	it('toggleBookmark schaltet um und meldet den neuen Zustand', async () => {
		expect(await toggleBookmark(repos, ref(2))).toBe(true);
		expect(await toggleBookmark(repos, ref(2))).toBe(false);
	});

	it('hält die Liste sortiert und frei von Doppelten und Fremdwerten', async () => {
		await repos.settings.set(bookmarksKey('kavita:101'), [9, 2, 2, -1, 'x', 1.5]);
		expect(await localBookmarks(repos, 'kavita:101')).toEqual([2, 9]);
	});

	it('zählt Seiten für die Anzeige ab 1', () => {
		expect(displayPage(0)).toBe(1);
	});
});

describe('Abgleich mit der Quelle', () => {
	it('verrechnet den Stand der Quelle mit wartenden Änderungen', () => {
		expect(
			mergeBookmarks(
				[1, 5],
				[
					{ kind: 'bookmark', page: 3 },
					{ kind: 'unbookmark', page: 1 }
				]
			)
		).toEqual([3, 5]);
	});

	function sourceWith(pages: number[]): ContentSource {
		return {
			...createFakeSource({ id: 'kavita', capabilities: { bookmarks: true } }),
			chapterBookmarks: vi.fn(async (chapterKey: string) =>
				pages.map((page) => ({ ...ref(page), chapterKey }))
			)
		};
	}

	it('übernimmt online die Lesezeichen der Quelle', async () => {
		const merged = await refreshBookmarks(
			{ repos, source: sourceWith([2, 7]), isOnline: () => true },
			'kavita:101'
		);
		expect(merged).toEqual([2, 7]);
		expect(await localBookmarks(repos, 'kavita:101')).toEqual([2, 7]);
	});

	it('behält wartende lokale Änderungen', async () => {
		await setBookmark(repos, ref(9), true);
		await repos.settings.set(bookmarksKey('kavita:101'), [2, 7, 9]);
		await setBookmark(repos, ref(2), false);
		const merged = await refreshBookmarks(
			{ repos, source: sourceWith([2, 7]), isOnline: () => true },
			'kavita:101'
		);
		expect(merged).toEqual([7, 9]);
	});

	it('ohne Netz, ohne Fähigkeit oder bei Fehlern bleibt der lokale Stand', async () => {
		await repos.settings.set(bookmarksKey('kavita:101'), [3]);
		expect(
			await refreshBookmarks(
				{ repos, source: sourceWith([8]), isOnline: () => false },
				'kavita:101'
			)
		).toEqual([3]);
		expect(
			await refreshBookmarks(
				{ repos, source: createFakeSource({ id: 'kavita' }), isOnline: () => true },
				'kavita:101'
			)
		).toEqual([3]);
		const failing: ContentSource = {
			...createFakeSource({ id: 'kavita', capabilities: { bookmarks: true } }),
			chapterBookmarks: async () => {
				throw new Error('offline');
			}
		};
		expect(
			await refreshBookmarks({ repos, source: failing, isOnline: () => true }, 'kavita:101')
		).toEqual([3]);
	});
});

describe('Senden über die Outbox (FR-605: nach dem Sync in Kavita)', () => {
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

	function bookmarkSource() {
		const calls: string[] = [];
		const source: ContentSource = {
			...createFakeSource({ id: 'kavita', capabilities: { bookmarks: true } }),
			bookmark: vi.fn(async (r: BookmarkRef) => void calls.push(`+${r.page}`)),
			unbookmark: vi.fn(async (r: BookmarkRef) => void calls.push(`-${r.page}`))
		};
		return { source, calls };
	}

	it('sendet offline gesetzte Lesezeichen in der Reihenfolge ihres Entstehens', async () => {
		await repos.settings.set(bookmarksKey('kavita:101'), [9]);
		await setBookmark(repos, ref(4), true, 1000);
		await setBookmark(repos, ref(9), false, 1100);
		await setBookmark(repos, ref(6), true, 1200);
		const { source, calls } = bookmarkSource();
		const online = { value: false };
		const engine = engineWith(source, online);
		await engine.syncNow();
		expect(calls).toEqual([]);
		online.value = true;
		const result = await engine.syncNow();
		expect(result.sent).toBe(3);
		expect(calls).toEqual(['+4', '-9', '+6']);
		expect(await repos.outbox.count()).toBe(0);
	});

	it('wiederholt nach einem Fehler, ohne den Eintrag zu verlieren', async () => {
		await setBookmark(repos, ref(4), true, 1000);
		const { source, calls } = bookmarkSource();
		(source.bookmark as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('500'));
		const engine = engineWith(source);
		expect((await engine.syncNow()).failed).toBe(1);
		expect(await repos.outbox.count()).toBe(1);
		expect((await engine.syncNow()).sent).toBe(1);
		expect(calls).toEqual(['+4']);
	});
});
