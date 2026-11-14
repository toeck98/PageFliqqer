import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS, writeSetting } from '#lib/app/settings.ts';
import { HOME_ON_DECK_KEY } from '#lib/library/queries.ts';
import { savePace } from '#lib/reader/pace.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource, SeriesInfo } from '#lib/sources/types.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { ChapterRecord, DownloadRecord } from '#lib/storage/schema.ts';
import { refreshForTrip, loadTripCandidates, loadTripEnvironment } from './trip-sources.ts';
import { planTrip } from './trip-plan.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(async () => {
	db = new ReaderDb(`trip-${n++}`);
	repos = createRepos(db);
	await seed();
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const chapter = (id: number, series: number, volume: number, pagesRead = 0): ChapterRecord => ({
	id: `kavita:${id}`,
	volumeId: `kavita:${volume}`,
	seriesId: `kavita:${series}`,
	libraryId: 'kavita:1',
	number: String(id),
	title: `K${id}`,
	pages: 20,
	pagesRead,
	sortOrder: id,
	format: 'image',
	fetchedAt: 1
});

async function seed() {
	for (const s of [1, 2]) {
		await repos.series.putMany([
			{
				id: `kavita:${s}`,
				libraryId: 'kavita:1',
				name: `Serie ${s}`,
				format: 'image',
				pages: 60,
				pagesRead: 0,
				coverKey: null,
				fetchedAt: 1
			}
		]);
	}
	// Serie 1: Kapitel 11 gelesen, 12 angefangen, 13 ungelesen
	await repos.volumes.replaceForSeries(
		'kavita:1',
		[{ id: 'kavita:101', seriesId: 'kavita:1', number: 1, name: 'B1', fetchedAt: 1 }],
		[chapter(11, 1, 101, 20), chapter(12, 1, 101, 5), chapter(13, 1, 101)]
	);
	// Serie 2: nichts gelesen
	await repos.volumes.replaceForSeries(
		'kavita:2',
		[{ id: 'kavita:102', seriesId: 'kavita:2', number: 1, name: 'B1', fetchedAt: 1 }],
		[chapter(21, 2, 102), chapter(22, 2, 102)]
	);
	await repos.settings.set(HOME_ON_DECK_KEY, ['kavita:1']);
}

const deps = (over = {}) => ({
	repos,
	isOnline: () => true,
	freeBytes: async () => 10_000_000_000,
	...over
});

describe('Kandidaten für den Reisemodus (FR-615)', () => {
	it('nimmt aus "Weiterlesen" die Kapitel ab dem ersten ungelesenen', async () => {
		const candidates = await loadTripCandidates(deps());
		expect(candidates.map((c) => c.chapterKey)).toEqual(['kavita:12', 'kavita:13']);
		expect(candidates[0]).toMatchObject({
			origin: 'continue',
			readState: 'reading',
			pagesRead: 5,
			seriesName: 'Serie 1',
			local: false
		});
	});

	it('nimmt Leselisten mit Fortschritt, aber keine unberührten oder fertigen', async () => {
		const entry = (list: string, order: number, chapterId: string, read: number) => ({
			readingListId: list,
			order,
			itemId: `${list}-${order}`,
			chapterId,
			volumeId: 'kavita:102',
			seriesId: 'kavita:2',
			libraryId: 'kavita:1',
			seriesName: 'Serie 2',
			title: chapterId,
			pagesTotal: 20,
			pagesRead: read
		});
		await repos.readingLists.replaceItems('kavita:7', [
			entry('kavita:7', 0, 'kavita:21', 20),
			entry('kavita:7', 1, 'kavita:22', 0)
		]);
		// Unberührte Liste
		await repos.readingLists.replaceItems('kavita:8', [entry('kavita:8', 0, 'kavita:23', 0)]);
		// Fertige Liste
		await repos.readingLists.replaceItems('kavita:9', [entry('kavita:9', 0, 'kavita:24', 20)]);
		await repos.readingLists.putLists(
			['kavita:7', 'kavita:8', 'kavita:9'].map((id) => ({
				id,
				title: id,
				summary: '',
				itemCount: 1,
				promoted: false,
				coverKey: null,
				fetchedAt: 1
			}))
		);
		const candidates = await loadTripCandidates(deps());
		const fromList = candidates.filter((c) => c.origin === 'list');
		// Nur die Liste mit Fortschritt; das gelesene Kapitel bleibt Kandidat und fällt erst im Plan weg.
		expect(fromList.map((c) => c.chapterKey)).toEqual(['kavita:21', 'kavita:22']);
		const plan = planTrip({
			hours: 5,
			pagesPerHour: 100,
			candidates: fromList,
			freeBytes: null,
			budgetRemainingBytes: null
		});
		expect(plan.items.map((i) => i.chapterKey)).toEqual(['kavita:22']);
	});

	it('nimmt die Serien mit Download-Regel', async () => {
		await repos.downloadRules.add({
			seriesId: 'kavita:2',
			keepNextUnread: 2,
			deleteAfterRead: false,
			enabled: true
		});
		const candidates = await loadTripCandidates(deps());
		expect(candidates.filter((c) => c.origin === 'rule').map((c) => c.chapterKey)).toEqual([
			'kavita:21',
			'kavita:22'
		]);
	});

	it('merkt, was schon vollständig auf dem Gerät liegt', async () => {
		const done: DownloadRecord = {
			chapterId: 'kavita:13',
			seriesId: 'kavita:1',
			volumeId: 'kavita:101',
			libraryId: 'kavita:1',
			kind: 'image',
			state: 'complete',
			unitsTotal: 20,
			unitsDone: 20,
			bytes: 40_000_000,
			createdAt: 1,
			completedAt: 2,
			lastReadAt: null,
			pinned: false,
			origin: 'manual',
			error: null
		};
		await repos.downloads.put(done);
		const candidates = await loadTripCandidates(deps());
		expect(candidates.find((c) => c.chapterKey === 'kavita:13')?.local).toBe(true);
		// Die Größe stammt aus dem Mittel der geladenen Kapitel (2 MB je Seite).
		expect(candidates.find((c) => c.chapterKey === 'kavita:12')?.estimatedBytes).toBe(40_000_000);
	});

	it('übernimmt Größen der Quelle für die ersten Kandidaten', async () => {
		const candidates = await loadTripCandidates(deps(), {
			refineSize: async (key) => (key === 'kavita:12' ? 77_000_000 : null)
		});
		expect(candidates[0]?.estimatedBytes).toBe(77_000_000);
		expect(candidates[1]?.estimatedBytes).not.toBe(77_000_000);
	});

	it('Fehler bei der Größenabfrage stören nicht', async () => {
		const candidates = await loadTripCandidates(deps(), {
			refineSize: async () => {
				throw new Error('503');
			}
		});
		expect(candidates).toHaveLength(2);
	});

	it('liefert ohne Daten einen leeren Vorschlag', async () => {
		await repos.settings.remove(HOME_ON_DECK_KEY);
		expect(await loadTripCandidates(deps())).toEqual([]);
	});

	it('führt zusammen mit der Auswahllogik zu einem Vorschlag', async () => {
		const candidates = await loadTripCandidates(deps());
		const plan = planTrip({
			hours: 1,
			pagesPerHour: 30,
			candidates,
			freeBytes: 10_000_000_000,
			budgetRemainingBytes: null
		});
		expect(plan.items.filter((i) => i.selected).map((i) => i.chapterKey)).toEqual([
			'kavita:12',
			'kavita:13'
		]);
		expect(plan.summary.pages).toBe(35);
	});
});

describe('Auffrischen', () => {
	it('lädt online "Weiterlesen" und die Serien nach', async () => {
		const deck: SeriesInfo[] = [
			{
				key: 'kavita:2',
				libraryKey: 'kavita:1',
				name: 'Serie 2',
				format: 'image',
				pages: 40,
				pagesRead: 10
			}
		];
		const source: ContentSource = {
			...createFakeSource({ id: 'kavita' }),
			onDeck: async () => ({
				items: deck,
				pageNumber: 1,
				pageSize: 24,
				totalItems: 1,
				totalPages: 1
			})
		};
		await refreshForTrip(deps({ sync: { source, repos, now: () => 5 } }));
		expect(await repos.settings.get(HOME_ON_DECK_KEY)).toEqual(['kavita:2']);
	});

	it('tut offline und ohne Quelle nichts', async () => {
		await refreshForTrip(deps({ isOnline: () => false }));
		await refreshForTrip(deps());
		expect(await repos.settings.get(HOME_ON_DECK_KEY)).toEqual(['kavita:1']);
	});
});

describe('Rahmenbedingungen', () => {
	it('Standardtempo, freier Speicher, kein Budget', async () => {
		expect(await loadTripEnvironment(deps())).toEqual({
			pagesPerHour: 80,
			paceMeasured: false,
			freeBytes: 10_000_000_000,
			budgetRemainingBytes: null
		});
	});

	it('gemessenes Tempo und das Budget abzüglich der belegten Downloads', async () => {
		await savePace(repos, { pages: 60, ms: 30 * 60_000 });
		await writeSetting(repos, SETTINGS.storageBudgetGb, 1);
		await repos.downloads.put({
			chapterId: 'kavita:13',
			seriesId: 'kavita:1',
			volumeId: 'kavita:101',
			libraryId: 'kavita:1',
			kind: 'image',
			state: 'complete',
			unitsTotal: 20,
			unitsDone: 20,
			bytes: 300_000_000,
			createdAt: 1,
			completedAt: 2,
			lastReadAt: null,
			pinned: false,
			origin: 'manual',
			error: null
		});
		expect(await loadTripEnvironment(deps())).toMatchObject({
			pagesPerHour: 120,
			paceMeasured: true,
			budgetRemainingBytes: 700_000_000
		});
	});
});
