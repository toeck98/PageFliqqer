import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { CollectionInfo, ContentSource, SeriesInfo } from '#lib/sources/types.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { SyncDeps } from './cache.ts';
import {
	collectionSeriesKey,
	collectionSeriesView,
	collectionTitle,
	collectionsOverview,
	supportsCollections,
	syncCollectionSeries,
	syncCollections,
	syncWantToRead,
	wantToReadView,
	COLLECTIONS_KEY
} from './collections.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(() => {
	db = new ReaderDb(`collections-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const series = (id: number): SeriesInfo => ({
	key: `kavita:${id}`,
	libraryKey: 'kavita:1',
	name: `Serie ${id}`,
	format: 'image',
	pages: 10,
	pagesRead: 0
});

const collections: CollectionInfo[] = [
	{ key: 'kavita:2', title: 'Zebra', summary: '', itemCount: 1, promoted: false },
	{ key: 'kavita:1', title: 'Alpha', summary: 'a', itemCount: 2, promoted: true }
];

function makeSource(pageSize = 2): ContentSource {
	const paged = (items: SeriesInfo[], pageNumber: number, size: number) => ({
		items: items.slice((pageNumber - 1) * size, pageNumber * size),
		pageNumber,
		pageSize: size,
		totalItems: items.length,
		totalPages: Math.max(1, Math.ceil(items.length / size))
	});
	return {
		...createFakeSource({ id: 'kavita', capabilities: { collections: true } }),
		collections: async () => collections,
		collectionSeries: async (key, req) =>
			paged(key === 'kavita:1' ? [series(5), series(2), series(4)] : [], req.pageNumber, pageSize),
		wantToRead: async (req) => paged([series(3), series(1)], req.pageNumber, pageSize)
	};
}

const deps = (source: ContentSource): SyncDeps => ({ source, repos, now: () => 1234 });

describe('Sammlungen (FR-107)', () => {
	it('lädt die Sammlungen und zeigt sie nach Titel sortiert', async () => {
		await syncCollections(deps(makeSource()));
		expect((await collectionsOverview(repos)).map((c) => c.title)).toEqual(['Alpha', 'Zebra']);
		expect(await collectionTitle(repos, 'kavita:1')).toBe('Alpha');
		expect(await collectionTitle(repos, 'kavita:99')).toBeUndefined();
	});

	it('ohne gespeicherten Stand ist die Übersicht leer', async () => {
		expect(await collectionsOverview(repos)).toEqual([]);
	});

	it('lädt die Serien einer Sammlung seitenweise und behält die Reihenfolge der Quelle', async () => {
		await syncCollectionSeries(deps(makeSource(2)), 'kavita:1');
		const view = await collectionSeriesView(repos, 'kavita:1');
		expect(view.loaded).toBe(true);
		expect(view.series.map((s) => s.id)).toEqual(['kavita:5', 'kavita:2', 'kavita:4']);
		// Die Serien liegen auch im Spiegel und lassen sich öffnen.
		expect((await repos.series.get('kavita:2'))?.name).toBe('Serie 2');
	});

	it('unterscheidet "noch nie geladen" von "leer"', async () => {
		expect((await collectionSeriesView(repos, 'kavita:1')).loaded).toBe(false);
		await syncCollectionSeries(deps(makeSource()), 'kavita:2');
		expect(await collectionSeriesView(repos, 'kavita:2')).toEqual({ loaded: true, series: [] });
	});

	it('lässt Serien aus, die der Spiegel nicht kennt', async () => {
		await syncCollectionSeries(deps(makeSource()), 'kavita:1');
		await repos.series.remove('kavita:2');
		expect((await collectionSeriesView(repos, 'kavita:1')).series.map((s) => s.id)).toEqual([
			'kavita:5',
			'kavita:4'
		]);
	});

	it('verträgt beschädigte gespeicherte Werte', async () => {
		await repos.settings.set(COLLECTIONS_KEY, {
			items: [{ key: 1 }, collections[0]],
			fetchedAt: 1
		});
		expect((await collectionsOverview(repos)).map((c) => c.title)).toEqual(['Zebra']);
		await repos.settings.set(collectionSeriesKey('kavita:1'), 'kaputt');
		expect((await collectionSeriesView(repos, 'kavita:1')).loaded).toBe(false);
		await repos.settings.set(COLLECTIONS_KEY, 42);
		expect(await collectionsOverview(repos)).toEqual([]);
	});
});

describe('Merkliste (FR-107)', () => {
	it('lädt "Want to read" und zeigt die Serien in der Reihenfolge der Quelle', async () => {
		await syncWantToRead(deps(makeSource(1)));
		const view = await wantToReadView(repos);
		expect(view.series.map((s) => s.name)).toEqual(['Serie 3', 'Serie 1']);
	});

	it('vor dem ersten Laden ist sie nicht geladen', async () => {
		expect((await wantToReadView(repos)).loaded).toBe(false);
	});
});

describe('Unterstützung', () => {
	it('nur Quellen mit Fähigkeit und Funktion', () => {
		expect(supportsCollections(deps(makeSource()))).toBe(true);
		expect(supportsCollections(deps(createFakeSource({ id: 'kavita' })))).toBe(false);
		expect(supportsCollections(undefined)).toBe(false);
	});

	it('tun nichts, wenn die Quelle die Funktionen nicht hat', async () => {
		const bare = createFakeSource({ id: 'kavita' });
		await syncCollections(deps(bare));
		await syncCollectionSeries(deps(bare), 'kavita:1');
		await syncWantToRead(deps(bare));
		expect(await repos.settings.all()).toEqual([]);
	});
});
