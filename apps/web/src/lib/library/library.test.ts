import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_KEY, createMockKavita } from '../../../../../packages/mock-kavita/src/server.ts';
import { NotFoundError, OfflineError } from '#lib/sources/errors.ts';
import { createKavitaSource } from '#lib/sources/kavita.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type {
	ChapterRecord,
	DownloadRecord,
	ProgressRecord,
	SeriesRecord
} from '#lib/storage/schema.ts';
import {
	revalidate,
	syncLibraries,
	syncLibrarySeries,
	syncReadingListItems,
	syncReadingLists,
	syncSeriesDetail,
	type SyncDeps
} from './cache.ts';
import { chapterProgress, sumProgress } from './progress.ts';
import {
	buildSeriesDetail,
	continueOffline,
	downloadedSeries,
	librariesView,
	readingListView,
	readingListsOverview,
	seriesDetailView,
	seriesForLibrary
} from './queries.ts';

const mock = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
let base = '';
beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());

let n = 0;
let db: ReaderDb;
let repos: Repos;
let deps: SyncDeps;
beforeEach(() => {
	db = new ReaderDb(`library-${n++}`);
	repos = createRepos(db);
	deps = {
		source: createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY }),
		repos,
		now: () => 1000
	};
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const complete = (
	chapterId: string,
	seriesId: string,
	extra: Partial<DownloadRecord> = {}
): DownloadRecord => ({
	chapterId,
	seriesId,
	volumeId: 'kavita:11',
	libraryId: 'kavita:1',
	kind: 'image',
	state: 'complete',
	unitsTotal: 1,
	unitsDone: 1,
	bytes: 1,
	createdAt: 1,
	completedAt: 1,
	lastReadAt: null,
	pinned: false,
	origin: 'manual',
	error: null,
	...extra
});

describe('Fortschritt', () => {
	it('unterscheidet ungelesen, angefangen und gelesen', () => {
		expect(chapterProgress(20, 0)).toMatchObject({ state: 'unread', fraction: 0 });
		expect(chapterProgress(20, 5)).toMatchObject({ state: 'reading', read: 5, fraction: 0.25 });
		expect(chapterProgress(20, 20)).toMatchObject({ state: 'read', fraction: 1 });
		expect(chapterProgress(20, 99).read).toBe(20);
		expect(chapterProgress(0, 5)).toEqual({ read: 0, total: 0, fraction: 0, state: 'unread' });
	});

	it('bevorzugt einen lokalen, noch nicht gemeldeten Stand', () => {
		expect(chapterProgress(20, 5, { pageNum: 12, dirty: true }).read).toBe(12);
		expect(chapterProgress(20, 5, { pageNum: 12, dirty: false }).read).toBe(5);
	});

	it('summiert Kapitel zu Band und Serie', () => {
		const sum = sumProgress([chapterProgress(10, 10), chapterProgress(30, 0)]);
		expect(sum).toMatchObject({ read: 10, total: 40, state: 'reading' });
		expect(sumProgress([])).toMatchObject({ total: 0, state: 'unread' });
	});
});

describe('Bibliotheken und Serien spiegeln (T-110)', () => {
	it('spiegelt Bibliotheken', async () => {
		await syncLibraries(deps);
		const view = await librariesView(repos);
		expect(view.map((l) => l.id)).toEqual(['kavita:1', 'kavita:2']);
		expect(view.every((l) => l.seriesCount === 0)).toBe(true);
	});

	it('lädt Serien seitenweise, meldet Fortschritt und räumt veraltete ab', async () => {
		await repos.series.putMany([seriesRecord('kavita:777', 'kavita:2', 'Veraltet')]);
		const progress: { loaded: number; total: number }[] = [];
		await syncLibrarySeries(deps, 'kavita:2', { pageSize: 2, onProgress: (p) => progress.push(p) });
		const list = await seriesForLibrary(repos, 'kavita:2', { downloadedOnly: false });
		expect(list).toHaveLength(3);
		expect(list.map((s) => s.id)).not.toContain('kavita:777');
		expect(progress.map((p) => p.loaded)).toEqual([2, 3]);
		expect(progress.every((p) => p.total === 3)).toBe(true);
		expect((await librariesView(repos)).length).toBe(0); // Bibliotheken wurden nicht mitgespiegelt
	});

	it('behält bei Abbruch des Durchlaufs den alten Stand', async () => {
		await repos.series.putMany([seriesRecord('kavita:777', 'kavita:2', 'Alt')]);
		const controller = new AbortController();
		controller.abort();
		await expect(
			syncLibrarySeries(deps, 'kavita:2', { signal: controller.signal })
		).rejects.toThrow();
		expect(await repos.series.get('kavita:777')).toBeDefined();
	});

	it('filtert auf heruntergeladene Serien (Offline-Filter)', async () => {
		await syncLibrarySeries(deps, 'kavita:2');
		const all = await seriesForLibrary(repos, 'kavita:2', { downloadedOnly: false });
		const second = all[1]!;
		await repos.downloads.put(complete('kavita:900', second.id));
		await repos.downloads.put(complete('kavita:901', all[0]!.id, { state: 'running' }));
		const only = await seriesForLibrary(repos, 'kavita:2', { downloadedOnly: true });
		expect(only.map((s) => s.id)).toEqual([second.id]);
		await syncLibraries(deps);
		expect((await librariesView(repos)).find((l) => l.id === 'kavita:2')).toMatchObject({
			seriesCount: 3,
			downloadedSeriesCount: 1
		});
	});

	it('sortiert Serien natürlich nach Sortiername', async () => {
		await repos.series.putMany([
			seriesRecord('kavita:1', 'kavita:2', 'Band 10'),
			seriesRecord('kavita:2', 'kavita:2', 'Band 2'),
			seriesRecord('kavita:3', 'kavita:2', 'Anfang')
		]);
		const names = (await seriesForLibrary(repos, 'kavita:2', { downloadedOnly: false })).map(
			(s) => s.name
		);
		expect(names).toEqual(['Anfang', 'Band 2', 'Band 10']);
	});
});

describe('Serie, Bände und Kapitel offline (FR-106)', () => {
	it('baut die Detailansicht aus dem Spiegel genauso auf wie die Quelle sie liefert', async () => {
		const detail = await syncSeriesDetail(deps, 'kavita:1');
		const view = await seriesDetailView(repos, 'kavita:1');
		expect(view).toBeDefined();
		const fromSource = [...detail.volumes.flatMap((v) => v.chapters), ...detail.looseChapters]
			.map((c) => c.key)
			.sort();
		const fromMirror = [...view!.volumes.flatMap((v) => v.chapters), ...view!.looseChapters]
			.map((c) => c.id)
			.sort();
		expect(fromMirror).toEqual(fromSource);
		expect(fromMirror).toContain('kavita:101');
		expect(view!.volumes.map((v) => v.id)).toEqual(detail.volumes.map((v) => v.key));
		expect(view!.looseChapters.map((c) => c.id)).toEqual(detail.looseChapters.map((c) => c.key));
	});

	it('zeigt den gespiegelten Stand auch, wenn die Quelle nicht mehr erreichbar ist', async () => {
		await syncSeriesDetail(deps, 'kavita:1');
		const unreachable = createKavitaSource({
			baseUrl: 'http://127.0.0.1:1',
			getAuthKey: () => 'x'
		});
		const outcome = await revalidate(
			() => syncSeriesDetail({ ...deps, source: unreachable }, 'kavita:1'),
			{
				canFetch: () => true,
				report: () => undefined
			}
		);
		expect(outcome.status).toBe('offline');
		expect((await seriesDetailView(repos, 'kavita:1'))?.series.id).toBe('kavita:1');
	});

	it('ersetzt Kapitel, die die Quelle nicht mehr kennt', async () => {
		await syncSeriesDetail(deps, 'kavita:1');
		await repos.chapters.putMany([
			{ ...chapterRecord('kavita:999', 'kavita:1'), volumeId: 'kavita:11' }
		]);
		await syncSeriesDetail(deps, 'kavita:1');
		expect(await repos.chapters.get('kavita:999')).toBeUndefined();
	});

	it('ordnet Kapitel ohne gespeicherten Band als lose ein und sortiert Bände', () => {
		const series = seriesRecord('kavita:1', 'kavita:1', 'S');
		const view = buildSeriesDetail({
			series,
			volumes: [
				{ id: 'kavita:22', seriesId: 'kavita:1', number: 2, name: '2', fetchedAt: 1 },
				{ id: 'kavita:21', seriesId: 'kavita:1', number: 1, name: '1', fetchedAt: 1 },
				{ id: 'kavita:29', seriesId: 'kavita:1', number: null, name: 'Sonder', fetchedAt: 1 }
			],
			chapters: [
				{ ...chapterRecord('kavita:2', 'kavita:1'), volumeId: 'kavita:22', pagesRead: 20 },
				{ ...chapterRecord('kavita:1', 'kavita:1'), volumeId: 'kavita:21' },
				{ ...chapterRecord('kavita:3', 'kavita:1'), volumeId: 'kavita:500', sortOrder: 2 },
				{ ...chapterRecord('kavita:4', 'kavita:1'), volumeId: 'kavita:500', sortOrder: 1 }
			],
			progress: new Map<string, ProgressRecord>([
				[
					'kavita:1',
					{
						chapterId: 'kavita:1',
						seriesId: 'kavita:1',
						volumeId: 'kavita:21',
						libraryId: 'kavita:1',
						pageNum: 7,
						bookScrollId: null,
						updatedAtLocal: 1,
						serverLastModifiedUtc: null,
						dirty: true
					}
				]
			]),
			downloads: new Map([['kavita:2', complete('kavita:2', 'kavita:1')]])
		});
		expect(view.volumes.map((v) => v.number)).toEqual([1, 2, null]);
		expect(view.looseChapters.map((c) => c.id)).toEqual(['kavita:4', 'kavita:3']);
		expect(view.volumes[0]!.chapters[0]!.progress).toMatchObject({ state: 'reading', read: 7 });
		expect(view.volumes[1]!.chapters[0]!.progress.state).toBe('read');
		expect(view.volumes[1]!.chapters[0]!.download?.state).toBe('complete');
		expect(view.progress.total).toBe(80);
	});
});

describe('Leselisten (T-114)', () => {
	it('spiegelt Listen und Einträge in Reihenfolge und zeigt sie offline', async () => {
		const keys = await syncReadingLists(deps);
		expect(keys.length).toBeGreaterThan(0);
		const key = keys[0]!;
		await syncReadingListItems(deps, key);
		const overview = await readingListsOverview(repos);
		expect(overview.map((l) => l.id).sort()).toEqual([...keys].sort());
		const view = await readingListView(repos, key);
		expect(view).toBeDefined();
		expect(view!.entries.map((e) => e.order)).toEqual(
			view!.entries.map((e) => e.order).sort((a, b) => a - b)
		);
		expect(view!.entries.length).toBe(view!.list.itemCount);
		expect(view!.entries[0]!.chapterId).toMatch(/^kavita:\d+$/);
	});

	it('zeigt Download-Zustand und Fortschritt je Eintrag', async () => {
		const [key] = await syncReadingLists(deps);
		await syncReadingListItems(deps, key!);
		const first = (await readingListView(repos, key!))!.entries[0]!;
		await repos.downloads.put(complete(first.chapterId, first.seriesId));
		const view = await readingListView(repos, key!);
		expect(view!.entries[0]!.download?.state).toBe('complete');
		expect(view!.entries[0]!.progress.total).toBe(first.pagesTotal);
	});

	it('entfernt Listen, die die Quelle nicht mehr liefert', async () => {
		await repos.readingLists.putLists([
			{
				id: 'kavita:9999',
				title: 'Weg',
				summary: '',
				itemCount: 0,
				promoted: false,
				coverKey: null,
				fetchedAt: 1
			}
		]);
		await syncReadingLists(deps);
		expect(await repos.readingLists.get('kavita:9999')).toBeUndefined();
	});
});

describe('Startseite offline (T-108)', () => {
	it('liefert zuletzt gelesene, heruntergeladene und noch nicht beendete Kapitel', async () => {
		await syncSeriesDetail(deps, 'kavita:1');
		const detail = (await seriesDetailView(repos, 'kavita:1'))!;
		const chapter = [...detail.volumes.flatMap((v) => v.chapters), ...detail.looseChapters][0]!;
		const row = (chapterId: string, pageNum: number, at: number): ProgressRecord => ({
			chapterId,
			seriesId: chapter.seriesId,
			volumeId: chapter.volumeId,
			libraryId: chapter.libraryId,
			pageNum,
			bookScrollId: null,
			updatedAtLocal: at,
			serverLastModifiedUtc: null,
			dirty: true
		});
		// Nicht heruntergeladen: erscheint offline nicht.
		await repos.progress.put(row('kavita:555', 3, 99));
		// Heruntergeladen und angefangen: erscheint.
		await repos.downloads.put(complete(chapter.id, chapter.seriesId));
		await repos.progress.put(row(chapter.id, 2, 50));
		const entries = await continueOffline(repos);
		expect(entries.map((e) => e.chapter.id)).toEqual([chapter.id]);
		expect(entries[0]!.progress.state).toBe('reading');
		// Ganz gelesen: erscheint nicht mehr.
		await repos.progress.put(row(chapter.id, chapter.pages, 60));
		expect(await continueOffline(repos)).toEqual([]);
	});

	it('liefert ohne Downloads nichts und listet heruntergeladene Serien', async () => {
		expect(await continueOffline(repos)).toEqual([]);
		expect(await downloadedSeries(repos)).toEqual([]);
		await repos.series.putMany([
			seriesRecord('kavita:1', 'kavita:1', 'A'),
			seriesRecord('kavita:2', 'kavita:1', 'B')
		]);
		await repos.downloads.put(complete('kavita:10', 'kavita:1', { completedAt: 5 }));
		await repos.downloads.put(complete('kavita:20', 'kavita:2', { completedAt: 9 }));
		await repos.downloads.put(complete('kavita:21', 'kavita:2', { completedAt: 7 }));
		expect((await downloadedSeries(repos)).map((s) => s.id)).toEqual(['kavita:2', 'kavita:1']);
	});
});

describe('revalidate', () => {
	const hooks = (canFetch = true) => ({ canFetch: () => canFetch, report: vi.fn() });

	it('versucht ohne Netz gar nicht erst', async () => {
		const task = vi.fn();
		const h = hooks(false);
		expect(await revalidate(task, h)).toEqual({ status: 'offline' });
		expect(task).not.toHaveBeenCalled();
		expect(h.report).not.toHaveBeenCalled();
	});

	it('meldet Erfolg und Netzfehler an den Online-Zustand', async () => {
		const ok = hooks();
		expect(await revalidate(async () => 1, ok)).toEqual({ status: 'fresh' });
		expect(ok.report).toHaveBeenCalledWith(true);
		const offline = hooks();
		expect(await revalidate(() => Promise.reject(new OfflineError('x')), offline)).toEqual({
			status: 'offline'
		});
		expect(offline.report).toHaveBeenCalledWith(false);
	});

	it('ordnet übrige Fehler und Abbruch ein, ohne zu werfen', async () => {
		const error = new NotFoundError('x', 404);
		expect(await revalidate(() => Promise.reject(error), hooks())).toEqual({
			status: 'error',
			error
		});
		const abort = new DOMException('x', 'AbortError');
		expect(await revalidate(() => Promise.reject(abort), hooks())).toEqual({ status: 'aborted' });
	});
});

function seriesRecord(id: string, libraryId: string, name: string): SeriesRecord {
	return {
		id,
		libraryId,
		name,
		format: 'image',
		pages: 10,
		pagesRead: 0,
		coverKey: null,
		fetchedAt: 1
	};
}

function chapterRecord(id: string, seriesId: string): ChapterRecord {
	return {
		id,
		volumeId: 'kavita:11',
		seriesId,
		libraryId: 'kavita:1',
		number: id,
		title: '',
		pages: 20,
		format: 'image',
		fetchedAt: 1
	};
}
