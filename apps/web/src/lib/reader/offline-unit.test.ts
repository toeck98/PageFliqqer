import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadEngine } from '#lib/downloads/engine.ts';
import { OfflineError } from '#lib/sources/errors.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import { createDirectStorageClient, type StorageClient } from '#lib/storage/client.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createOpfsBackend } from '#lib/storage/opfs-backend.ts';
import { pagePath } from '#lib/storage/opfs-paths.ts';
import { createOpfsSimulation } from '#lib/storage/opfs-simulation.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import { createReadingContextService } from './context.ts';
import { createLocalPageReader, describeLocalUnit, touchDownload } from './offline-unit.ts';
import { createPageLoader } from './page-loader.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;
let storage: StorageClient;
beforeEach(() => {
	db = new ReaderDb(`offline-unit-${n++}`);
	repos = createRepos(db);
	storage = createDirectStorageClient(createOpfsBackend(createOpfsSimulation().root));
});
afterEach(async () => {
	db.close();
	await db.delete();
});

/** Lädt Kapitel über die echte Engine herunter (mit Seitenmaßen), danach "Flugmodus". */
async function downloaded(chapters: Record<string, number>) {
	const source: ContentSource = {
		...createFakeSource({ id: 'kavita', capabilities: { pageDimensions: true } }),
		describeUnit: async (key, options) => ({
			key,
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			libraryKey: 'kavita:1',
			format: 'image',
			pages: chapters[key] ?? 0,
			title: `Titel ${key}`,
			dimensions: options?.includeDimensions
				? Array.from({ length: chapters[key] ?? 0 }, (_, page) => ({
						page,
						width: 800,
						height: 1200,
						isWide: page === 2
					}))
				: undefined
		}),
		fetchPage: async (key, page) => new Blob([`${key}#${page}`], { type: 'image/webp' })
	};
	const engine = new DownloadEngine({
		repos,
		storage,
		sourceFor: () => source,
		isOnline: () => true,
		now: () => Date.now(),
		sleep: async () => undefined
	});
	await engine.start();
	for (const key of Object.keys(chapters)) await engine.enqueue(key);
	await engine.idle();
}

describe('Kapitel-Info offline (FR-305)', () => {
	it('beschreibt ein heruntergeladenes Kapitel aus chapters, downloads und pages', async () => {
		await downloaded({ 'kavita:101': 5 });
		const unit = await describeLocalUnit(repos, 'kavita:101');
		expect(unit).toMatchObject({
			key: 'kavita:101',
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			libraryKey: 'kavita:1',
			format: 'image',
			pages: 5
		});
		// Titel steht im Katalogeintrag, der beim Herunterladen angelegt wurde.
		expect(unit?.title).toBe('Titel kavita:101');
		expect(unit?.dimensions).toHaveLength(5);
		expect(unit?.dimensions?.[2]).toEqual({ page: 2, width: 800, height: 1200, isWide: true });
		expect(unit?.dimensions?.[0]).toMatchObject({ isWide: false });
	});

	it('fällt auf den Download-Eintrag zurück, wenn der Katalog das Kapitel nicht kennt', async () => {
		await repos.downloads.put({
			chapterId: 'kavita:7',
			seriesId: 'kavita:1',
			volumeId: 'kavita:11',
			libraryId: 'kavita:1',
			kind: 'pdf',
			state: 'complete',
			unitsTotal: 9,
			unitsDone: 9,
			bytes: 1,
			createdAt: 1,
			completedAt: 2,
			lastReadAt: null,
			pinned: false,
			origin: 'manual',
			error: null
		});
		expect(await describeLocalUnit(repos, 'kavita:7')).toMatchObject({
			format: 'pdf',
			pages: 9,
			title: '',
			dimensions: undefined
		});
	});

	it('beschreibt aus dem Katalog allein, ohne Seitenmaße', async () => {
		await repos.chapters.putMany([
			{
				id: 'kavita:8',
				volumeId: 'kavita:11',
				seriesId: 'kavita:1',
				libraryId: 'kavita:1',
				number: '8',
				title: 'Acht',
				pages: 12,
				format: 'image',
				fetchedAt: 1
			}
		]);
		expect(await describeLocalUnit(repos, 'kavita:8')).toMatchObject({
			pages: 12,
			title: 'Acht',
			dimensions: undefined
		});
		expect(await describeLocalUnit(repos, 'kavita:999')).toBeUndefined();
	});

	it('merkt die letzte Lesezeit nur für heruntergeladene Kapitel', async () => {
		await downloaded({ 'kavita:101': 2 });
		await touchDownload(repos, 'kavita:101', 4711);
		await touchDownload(repos, 'kavita:5', 4711);
		expect((await repos.downloads.get('kavita:101'))?.lastReadAt).toBe(4711);
		expect(await repos.downloads.get('kavita:5')).toBeUndefined();
	});
});

describe('Seiten aus dem Speicher (FR-305)', () => {
	it('liefert Seiten mit dem gespeicherten MIME-Typ, ohne das Netz zu fragen', async () => {
		await downloaded({ 'kavita:101': 4 });
		const readLocal = createLocalPageReader({ repos, storage });
		const signal = new AbortController().signal;
		const blob = await readLocal('kavita:101', 3, { signal });
		expect(blob?.type).toBe('image/webp');
		expect(await blob?.text()).toBe('kavita:101#3');
	});

	it('meldet fehlende Seiten, Einträge ohne Datei und Abbruch als nicht lokal', async () => {
		await downloaded({ 'kavita:101': 4 });
		const readLocal = createLocalPageReader({ repos, storage });
		const controller = new AbortController();
		expect(await readLocal('kavita:101', 9, { signal: controller.signal })).toBeUndefined();
		expect(await readLocal('kavita:555', 0, { signal: controller.signal })).toBeUndefined();
		await storage.remove(pagePath('kavita:101', 1));
		expect(await readLocal('kavita:101', 1, { signal: controller.signal })).toBeUndefined();
		controller.abort();
		expect(await readLocal('kavita:101', 0, { signal: controller.signal })).toBeUndefined();
	});

	it('der Seitenlader liest heruntergeladene Seiten ohne Netz und geht für fehlende ins Netz', async () => {
		await downloaded({ 'kavita:101': 4 });
		await storage.remove(pagePath('kavita:101', 2));
		const fetchPage = vi.fn(async () => {
			throw new OfflineError('Flugmodus');
		});
		const loader = createPageLoader(
			{
				fetchPage,
				createObjectURL: (blob) => `blob:${blob.size}`,
				revokeObjectURL: () => undefined,
				readLocal: createLocalPageReader({ repos, storage })
			},
			{ chapterKey: 'kavita:101', pageCount: 4, radius: 1 }
		);
		loader.setFocus([0]);
		expect(await loader.request(0)).toMatch(/^blob:/);
		expect(await loader.request(1)).toMatch(/^blob:/);
		expect(fetchPage).not.toHaveBeenCalled();
		// Seite 2 fehlt lokal und ohne Netz: Fehlerzustand statt falscher Anzeige.
		loader.setFocus([2]);
		await expect(loader.request(2)).rejects.toBeInstanceOf(OfflineError);
		expect(loader.state(2).status).toBe('error');
		loader.dispose();
	});
});

describe('Kapitelwechsel offline (FR-208)', () => {
	it('wechselt nur zu heruntergeladenen Kapiteln der lokalen Reihenfolge, sonst Hinweis', async () => {
		await downloaded({ 'kavita:101': 2, 'kavita:103': 2 });
		// Der Katalog kennt 101, 102, 103 in dieser Reihenfolge; 102 ist nicht heruntergeladen.
		const chapters = [101, 102, 103].map((id, index) => ({
			id: `kavita:${id}`,
			volumeId: 'kavita:11',
			seriesId: 'kavita:1',
			libraryId: 'kavita:1',
			number: String(id),
			title: `K${id}`,
			pages: 2,
			format: 'image' as const,
			fetchedAt: 1,
			sortOrder: index
		}));
		await repos.chapters.putMany(chapters);
		const service = createReadingContextService({
			source: createFakeSource({ id: 'kavita' }),
			repos,
			isOnline: () => false
		});
		const ctx = { kind: 'series', seriesKey: 'kavita:1' } as const;
		const ref = (id: number) => ({
			chapterKey: `kavita:${id}`,
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11'
		});
		expect(await service.neighbor(ctx, ref(101), 'next')).toEqual({
			status: 'unavailable',
			chapterKey: 'kavita:102'
		});
		expect(await service.neighbor(ctx, ref(103), 'prev')).toEqual({
			status: 'unavailable',
			chapterKey: 'kavita:102'
		});
		expect(await service.neighbor(ctx, ref(103), 'next')).toEqual({ status: 'none' });
		// 102 heruntergeladen: Der Wechsel geht.
		await downloaded({ 'kavita:102': 2 });
		expect(await service.neighbor(ctx, ref(101), 'next')).toEqual({
			status: 'found',
			chapterKey: 'kavita:102'
		});
	});
});
