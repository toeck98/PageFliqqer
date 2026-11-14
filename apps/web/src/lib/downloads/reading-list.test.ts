import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource, SizeScope } from '#lib/sources/types.ts';
import { createDirectStorageClient, type StorageClient } from '#lib/storage/client.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createOpfsBackend } from '#lib/storage/opfs-backend.ts';
import { pagePath } from '#lib/storage/opfs-paths.ts';
import { createOpfsSimulation } from '#lib/storage/opfs-simulation.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { ReadingListItemRecord } from '#lib/storage/schema.ts';
import { DownloadEngine } from './engine.ts';
import {
	deleteReadingListDownload,
	downloadReadingList,
	downloadedLists,
	estimateListDownload,
	fitsInStorage,
	isListDownloaded,
	scaleEstimate,
	selectListChapters,
	type ReadingListDeps
} from './reading-list.ts';
import { formatBytes, freeStorageBytes, readStorageSpace } from './space.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;
let storage: StorageClient;
beforeEach(() => {
	db = new ReaderDb(`lists-${n++}`);
	repos = createRepos(db);
	storage = createDirectStorageClient(createOpfsBackend(createOpfsSimulation().root));
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const L1 = 'kavita:500';
const L2 = 'kavita:501';

/** Eintrag einer Liste; Kapitel 1xx gehören zu Serie 1, 2xx zu Serie 2 (Liste über zwei Serien). */
const item = (list: string, order: number, chapter: number, pages = 4): ReadingListItemRecord => ({
	readingListId: list,
	order,
	itemId: `${list}-${order}`,
	chapterId: `kavita:${chapter}`,
	volumeId: `kavita:${chapter + 1000}`,
	seriesId: chapter < 200 ? 'kavita:1' : 'kavita:2',
	libraryId: 'kavita:1',
	seriesName: chapter < 200 ? 'Serie A' : 'Serie B',
	title: `Kapitel ${chapter}`,
	pagesTotal: pages
});

async function mirrorLists() {
	await repos.readingLists.replaceItems(L1, [
		item(L1, 0, 101),
		item(L1, 1, 102),
		item(L1, 2, 201),
		item(L1, 3, 202)
	]);
	// Kapitel 102 und 201 stehen auch in der zweiten Liste.
	await repos.readingLists.replaceItems(L2, [item(L2, 0, 102), item(L2, 1, 201), item(L2, 2, 301)]);
}

function setup(
	options: { online?: boolean; free?: number | null; sizes?: Record<string, number> } = {}
) {
	const state = { online: options.online ?? true, free: options.free ?? (null as number | null) };
	const fetched: string[] = [];
	const source: ContentSource = {
		...createFakeSource({ id: 'kavita' }),
		estimateSize: async (scope: SizeScope, key: string) =>
			options.sizes?.[`${scope}:${key}`] ?? null,
		describeUnit: async (key) => ({
			key,
			seriesKey: Number(key.split(':')[1]) < 200 ? 'kavita:1' : 'kavita:2',
			volumeKey: 'kavita:11',
			libraryKey: 'kavita:1',
			format: 'image',
			pages: 4,
			title: key
		}),
		fetchPage: async (key, page) => {
			fetched.push(`${key}#${page}`);
			return new Blob([`${key}#${page}`], { type: 'image/png' });
		}
	};
	const engine = new DownloadEngine({
		repos,
		storage,
		sourceFor: () => source,
		isOnline: () => state.online,
		now: () => Date.now(),
		sleep: async () => undefined,
		concurrency: 1
	});
	const deps: ReadingListDeps = {
		repos,
		engine,
		sourceFor: () => source,
		isOnline: () => state.online,
		freeBytes: async () => state.free,
		now: () => 1000
	};
	return { deps, engine, state, fetched };
}

describe('Reine Hilfen', () => {
	const items = [item(L1, 2, 201), item(L1, 0, 101), item(L1, 1, 102), item(L1, 3, 101)];

	it('wählt in Listenreihenfolge, ab einem Eintrag, ohne Doppelte', () => {
		expect(selectListChapters(items)).toEqual(['kavita:101', 'kavita:102', 'kavita:201']);
		expect(selectListChapters(items, 'kavita:102')).toEqual([
			'kavita:102',
			'kavita:201',
			'kavita:101'
		]);
		expect(selectListChapters(items, 'kavita:999')).toEqual([]);
		expect(selectListChapters([])).toEqual([]);
	});

	it('rechnet Schätzungen um und prüft den freien Platz', () => {
		expect(scaleEstimate(1000, 10, 4)).toBe(400);
		expect(scaleEstimate(1000, 10, 0)).toBe(0);
		expect(scaleEstimate(1000, 10, 40)).toBe(1000);
		expect(scaleEstimate(1000, 0, 0)).toBe(1000);
		expect(fitsInStorage(100, 200)).toBe(true);
		expect(fitsInStorage(300, 200)).toBe(false);
		expect(fitsInStorage(null, 200)).toBeNull();
		expect(fitsInStorage(100, null)).toBeNull();
	});

	it('liest freien Speicher und formatiert Größen', async () => {
		expect(await readStorageSpace(async () => ({ usage: 300, quota: 1000 }))).toEqual({
			usage: 300,
			quota: 1000,
			free: 700
		});
		expect(await freeStorageBytes(async () => ({ usage: 2000, quota: 1000 }))).toBe(0);
		expect(await readStorageSpace(async () => ({ usage: 1, quota: 0 }))).toBeNull();
		expect(
			await readStorageSpace(async () => {
				throw new Error('nicht erlaubt');
			})
		).toBeNull();
		expect(formatBytes(999, 'de')).toBe('999 B');
		expect(formatBytes(1_500_000, 'de')).toBe('1,5 MB');
		expect(formatBytes(320_000_000, 'de')).toBe('320 MB');
	});
});

describe('Liste herunterladen (FR-111)', () => {
	it('reiht alle fehlenden Einträge in Listenreihenfolge mit Herkunft "list" ein', async () => {
		await mirrorLists();
		const t = setup();
		// Kapitel 101 ist schon da.
		await repos.downloads.put({
			chapterId: 'kavita:101',
			seriesId: 'kavita:1',
			volumeId: 'kavita:11',
			libraryId: 'kavita:1',
			kind: 'image',
			state: 'complete',
			unitsTotal: 4,
			unitsDone: 4,
			bytes: 4,
			createdAt: 1,
			completedAt: 2,
			lastReadAt: null,
			pinned: false,
			origin: 'manual',
			error: null
		});
		await t.engine.start();
		const result = await downloadReadingList(t.deps, L1);
		await t.engine.idle();

		expect(result.queued).toEqual(['kavita:102', 'kavita:201', 'kavita:202']);
		expect(result.alreadyLocal).toBe(1);
		// Reihenfolge der Abrufe = Listenreihenfolge (über zwei Serien hinweg).
		expect([...new Set(t.fetched.map((f) => f.split('#')[0]))]).toEqual([
			'kavita:102',
			'kavita:201',
			'kavita:202'
		]);
		for (const key of result.queued) {
			expect(await repos.downloads.get(key)).toMatchObject({ origin: 'list', state: 'complete' });
		}
		expect(await isListDownloaded(repos, L1)).toBe(true);
		expect((await downloadedLists(repos))[L1]).toEqual({ since: 1000, from: null });
	});

	it('"ab hier herunterladen" nimmt nur diesen und die folgenden Einträge', async () => {
		await mirrorLists();
		const t = setup();
		const result = await downloadReadingList(t.deps, L1, { from: 'kavita:201' });
		expect(result.queued).toEqual(['kavita:201', 'kavita:202']);
		expect((await downloadedLists(repos))[L1]?.from).toBe('kavita:201');
		// Später die ganze Liste: sie gilt dann ganz.
		await downloadReadingList(t.deps, L1);
		expect((await downloadedLists(repos))[L1]?.from).toBeNull();
		// Und "ab hier" danach verengt sie nicht wieder.
		await downloadReadingList(t.deps, L1, { from: 'kavita:202' });
		expect((await downloadedLists(repos))[L1]?.from).toBeNull();
	});

	it('reiht nichts doppelt ein, wenn schon alles da ist', async () => {
		await mirrorLists();
		const t = setup();
		await t.engine.start();
		await downloadReadingList(t.deps, L1);
		await t.engine.idle();
		const again = await downloadReadingList(t.deps, L1);
		expect(again).toMatchObject({ queued: [], alreadyLocal: 4 });
	});
});

describe('Größenabschätzung (A-42, FR-308)', () => {
	it('schätzt die ganze Liste und warnt, wenn sie nicht in den freien Platz passt', async () => {
		await mirrorLists();
		const t = setup({ sizes: { [`readingList:${L1}`]: 4_000_000 }, free: 3_000_000 });
		const estimate = await estimateListDownload(t.deps, L1);
		expect(estimate).toEqual({
			chapters: 4,
			alreadyLocal: 0,
			bytes: 4_000_000,
			freeBytes: 3_000_000,
			fits: false
		});
	});

	it('rechnet "ab hier" und schon vorhandene Kapitel anteilig', async () => {
		await mirrorLists();
		const t = setup({ sizes: { [`readingList:${L1}`]: 4_000_000 }, free: 10_000_000 });
		const fromHere = await estimateListDownload(t.deps, L1, { from: 'kavita:201' });
		expect(fromHere).toMatchObject({ chapters: 2, bytes: 2_000_000, fits: true });
	});

	it('gibt null zurück, wenn offline oder die Quelle nichts schätzt, und 0, wenn nichts fehlt', async () => {
		await mirrorLists();
		const offline = setup({ online: false, sizes: { [`readingList:${L1}`]: 1 }, free: 5 });
		expect(await estimateListDownload(offline.deps, L1)).toMatchObject({ bytes: null, fits: null });
		const unknown = setup({ free: 5 });
		expect(await estimateListDownload(unknown.deps, L1)).toMatchObject({ bytes: null, fits: null });
		const noFree = setup({ sizes: { [`readingList:${L1}`]: 7 }, free: null });
		expect(await estimateListDownload(noFree.deps, L1)).toMatchObject({ bytes: 7, fits: null });

		await noFree.engine.start();
		await downloadReadingList(noFree.deps, L1);
		await noFree.engine.idle();
		expect(await estimateListDownload(noFree.deps, L1)).toMatchObject({ chapters: 0, bytes: 0 });
	});
});

describe('Sicheres Löschen einer heruntergeladenen Liste (FR-111)', () => {
	async function downloadBoth() {
		await mirrorLists();
		const t = setup();
		await t.engine.start();
		await downloadReadingList(t.deps, L1);
		await downloadReadingList(t.deps, L2);
		await t.engine.idle();
		return t;
	}

	it('Test: Ein Kapitel in zwei heruntergeladenen Listen bleibt erhalten, wenn eine der Listen gelöscht wird', async () => {
		const t = await downloadBoth();
		const result = await deleteReadingListDownload(t.deps, L1);

		// 101 und 202 gehören nur zu L1; 102 und 201 auch zu L2.
		expect(result.removed.sort()).toEqual(['kavita:101', 'kavita:202']);
		expect(result.kept).toEqual(
			expect.arrayContaining([
				{ key: 'kavita:102', reason: 'other-list' },
				{ key: 'kavita:201', reason: 'other-list' }
			])
		);
		expect(await repos.downloads.get('kavita:102')).toMatchObject({ state: 'complete' });
		expect(await storage.read(pagePath('kavita:102', 0))).not.toBeNull();
		expect(await repos.downloads.get('kavita:101')).toBeUndefined();
		expect(await storage.read(pagePath('kavita:101', 0))).toBeNull();
		expect(await repos.pages.countByChapter('kavita:101')).toBe(0);
		expect(await isListDownloaded(repos, L1)).toBe(false);

		// Wird auch die zweite Liste gelöscht, gehen die gemeinsamen Kapitel mit.
		const second = await deleteReadingListDownload(t.deps, L2);
		expect(second.removed.sort()).toEqual(['kavita:102', 'kavita:201', 'kavita:301']);
		expect(await repos.downloads.get('kavita:102')).toBeUndefined();
	});

	it('behält angepinnte, einzeln vorgemerkte und Kapitel mit offenem Stand', async () => {
		const t = await downloadBoth();
		await repos.downloads.update('kavita:101', { pinned: true });
		await repos.downloads.update('kavita:202', { origin: 'manual' });
		await repos.progress.put({
			chapterId: 'kavita:301',
			seriesId: 'kavita:3',
			volumeId: 'kavita:v',
			libraryId: 'kavita:1',
			pageNum: 2,
			bookScrollId: null,
			updatedAtLocal: 5,
			serverLastModifiedUtc: null,
			dirty: true
		});
		await repos.outbox.putProgress('kavita:301', { pageNum: 2 }, 5);

		const result = await deleteReadingListDownload(t.deps, L2);
		expect(result.kept).toContainEqual({ key: 'kavita:301', reason: 'outbox' });
		expect(result.removed).not.toContain('kavita:301');
		expect(await repos.downloads.get('kavita:301')).toBeDefined();

		const first = await deleteReadingListDownload(t.deps, L1);
		expect(first.kept).toEqual(
			expect.arrayContaining([
				{ key: 'kavita:101', reason: 'pinned' },
				{ key: 'kavita:202', reason: 'manual' }
			])
		);
		expect(await repos.downloads.get('kavita:101')).toBeDefined();
		expect(await repos.downloads.get('kavita:202')).toBeDefined();
	});

	it('behält Kapitel, die eine Regel oder die Reise vorgemerkt hat', async () => {
		await mirrorLists();
		const t = setup();
		await t.engine.start();
		await t.engine.enqueue('kavita:101', { origin: 'rule' });
		await downloadReadingList(t.deps, L1);
		await t.engine.idle();
		// Die Liste setzt die Herkunft nicht herab.
		expect((await repos.downloads.get('kavita:101'))?.origin).toBe('rule');
		const result = await deleteReadingListDownload(t.deps, L1);
		expect(result.kept).toContainEqual({ key: 'kavita:101', reason: 'origin' });
	});

	it('nimmt automatisch Vorgeladenes der Liste mit und beachtet "ab hier"', async () => {
		await mirrorLists();
		const t = setup();
		await t.engine.start();
		await t.engine.enqueue('kavita:202', { origin: 'ahead' });
		await downloadReadingList(t.deps, L1, { from: 'kavita:201' });
		await t.engine.idle();
		// 101 wurde nie über die Liste geladen, sondern einzeln.
		await t.engine.enqueue('kavita:101', { origin: 'list' });
		await t.engine.idle();

		const result = await deleteReadingListDownload(t.deps, L1);
		expect(result.removed.sort()).toEqual(['kavita:201', 'kavita:202']);
		expect(await repos.downloads.get('kavita:101')).toBeDefined();
	});

	it('ändert mit dryRun nichts', async () => {
		const t = await downloadBoth();
		const preview = await deleteReadingListDownload(t.deps, L1, { dryRun: true });
		expect(preview.removed).toHaveLength(2);
		expect(await repos.downloads.get('kavita:101')).toBeDefined();
		expect(await isListDownloaded(repos, L1)).toBe(true);
	});
});
