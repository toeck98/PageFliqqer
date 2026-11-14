import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_KEY, createMockKavita } from '../../../../../packages/mock-kavita/src/server.ts';
import { createKavitaSource } from '#lib/sources/kavita.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import { MIN_QUERY_LENGTH, normalizeQuery, searchSeries } from './search.ts';

const mock = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
let base = '';
beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(async () => {
	db = new ReaderDb(`search-${n++}`);
	repos = createRepos(db);
	await repos.libraries.replaceForSource('kavita', [
		{ id: 'kavita:1', name: 'Comics', type: 'comic', fetchedAt: 1 }
	]);
	await repos.series.putMany([
		{
			id: 'kavita:1',
			libraryId: 'kavita:1',
			name: 'Drachenreiter',
			format: 'image',
			pages: 1,
			pagesRead: 0,
			coverKey: null,
			fetchedAt: 1
		},
		{
			id: 'kavita:2',
			libraryId: 'kavita:1',
			name: 'Reiter der Nacht',
			format: 'pdf',
			pages: 1,
			pagesRead: 0,
			coverKey: null,
			fetchedAt: 1
		},
		{
			id: 'kavita:3',
			libraryId: 'kavita:1',
			name: 'Andere Serie',
			format: 'image',
			pages: 1,
			pagesRead: 0,
			coverKey: null,
			fetchedAt: 1
		}
	]);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const source = () => createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY });

describe('Suche (FR-105)', () => {
	it('bereinigt die Eingabe und sendet zu kurze Anfragen nicht', async () => {
		expect(normalizeQuery('  a   b ')).toBe('a b');
		const search = vi.fn();
		const src = { ...source(), search };
		const result = await searchSeries({ source: src, repos, canFetch: true }, ' a ');
		expect(MIN_QUERY_LENGTH).toBe(2);
		expect(result).toEqual({ origin: 'local', items: [] });
		expect(search).not.toHaveBeenCalled();
	});

	it('fragt online die Quelle', async () => {
		const report = vi.fn();
		const result = await searchSeries({ source: source(), repos, canFetch: true, report }, 'a');
		// "a" ist zu kurz; eine echte Anfrage braucht mindestens zwei Zeichen
		expect(result.items).toEqual([]);
		const found = await searchSeries({ source: source(), repos, canFetch: true, report }, 'ma');
		expect(found.origin).toBe('remote');
		expect(report).toHaveBeenCalledWith(true);
		for (const item of found.items) expect(item.seriesKey).toMatch(/^kavita:\d+$/);
	});

	it('sucht offline in den lokal bekannten Serien', async () => {
		const search = vi.fn();
		const result = await searchSeries(
			{ source: { ...source(), search }, repos, canFetch: false },
			'REITER'
		);
		expect(search).not.toHaveBeenCalled();
		expect(result.origin).toBe('local');
		expect(result.items.map((i) => i.seriesKey).sort()).toEqual(['kavita:1', 'kavita:2']);
		expect(result.items[0]?.libraryName).toBe('Comics');
	});

	it('fällt auf den lokalen Stand zurück, wenn die Quelle nicht erreichbar ist', async () => {
		const unreachable = createKavitaSource({
			baseUrl: 'http://127.0.0.1:1',
			getAuthKey: () => 'x'
		});
		const report = vi.fn();
		const result = await searchSeries(
			{ source: unreachable, repos, canFetch: true, report },
			'drachen'
		);
		expect(result.origin).toBe('local');
		expect(result.items.map((i) => i.name)).toEqual(['Drachenreiter']);
		expect(report).toHaveBeenCalledWith(false);
	});

	it('sucht lokal, wenn es gar keine Quelle gibt', async () => {
		const result = await searchSeries({ source: undefined, repos, canFetch: true }, 'serie');
		expect(result.items.map((i) => i.seriesKey)).toEqual(['kavita:3']);
	});

	it('reicht den Abbruch durch', async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(
			searchSeries({ source: source(), repos, canFetch: true }, 'drachen', controller.signal)
		).rejects.toThrow();
	});
});
