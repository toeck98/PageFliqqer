import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadEngine } from '#lib/downloads/engine.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import { createDirectStorageClient, type StorageClient } from './client.ts';
import { ReaderDb } from './db.ts';
import { INCOMPLETE_ERROR, checkAndRepair, checkIntegrity, repairIncomplete } from './integrity.ts';
import { createOpfsBackend } from './opfs-backend.ts';
import { chapterPrefix, pagePath } from './opfs-paths.ts';
import { createOpfsSimulation, type OpfsSimulation } from './opfs-simulation.ts';
import { createRepos, type Repos } from './repos/index.ts';

let n = 0;
let db: ReaderDb;
let repos: Repos;
let sim: OpfsSimulation;
let storage: StorageClient;
beforeEach(() => {
	db = new ReaderDb(`integrity-${n++}`);
	repos = createRepos(db);
	sim = createOpfsSimulation();
	storage = createDirectStorageClient(createOpfsBackend(sim.root));
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const PAGES: Record<string, number> = { 'kavita:101': 6, 'kavita:102': 4, 'kavita:103': 5 };

function makeSource() {
	const fetched: { key: string; page: number }[] = [];
	const source: ContentSource = {
		...createFakeSource({ id: 'kavita' }),
		describeUnit: async (key) => ({
			key,
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			libraryKey: 'kavita:1',
			format: 'image',
			pages: PAGES[key] ?? 3,
			title: key
		}),
		fetchPage: async (key, page) => {
			fetched.push({ key, page });
			return new Blob([`${key}#${page}`], { type: 'image/png' });
		}
	};
	return { source, fetched };
}

function engineFor(source: ContentSource) {
	return new DownloadEngine({
		repos,
		storage,
		sourceFor: () => source,
		isOnline: () => true,
		now: () => Date.now(),
		sleep: async () => undefined
	});
}

async function downloadAll(source: ContentSource): Promise<DownloadEngine> {
	const engine = engineFor(source);
	await engine.start();
	for (const key of Object.keys(PAGES)) await engine.enqueue(key);
	await engine.idle();
	for (const key of Object.keys(PAGES)) {
		expect((await repos.downloads.get(key))?.state).toBe('complete');
	}
	return engine;
}

describe('Integritätsprüfung (FR-313)', () => {
	it('meldet bei unversehrtem Speicher nichts und lässt alles in Ruhe', async () => {
		await downloadAll(makeSource().source);
		const filesBefore = sim.allFiles();
		const report = await checkIntegrity({ repos, storage });
		expect(report).toEqual({
			checked: 3,
			incomplete: [],
			orphanFiles: 0,
			orphanRows: 0,
			sweptPartials: 0
		});
		expect(sim.allFiles()).toEqual(filesBefore);
		expect((await repos.downloads.get('kavita:101'))?.state).toBe('complete');
	});

	it('Test: Nach Löschen des OPFS-Wurzelverzeichnisses sind alle Downloads als unvollständig markiert', async () => {
		await downloadAll(makeSource().source);
		sim.wipe();

		const report = await checkIntegrity({ repos, storage });

		expect(report.checked).toBe(3);
		expect(report.incomplete.map((c) => c.chapterId).sort()).toEqual(Object.keys(PAGES));
		for (const key of Object.keys(PAGES)) {
			expect(await repos.downloads.get(key)).toMatchObject({
				state: 'error',
				error: INCOMPLETE_ERROR,
				unitsDone: 0,
				bytes: 0,
				completedAt: null
			});
			expect(await repos.pages.countByChapter(key)).toBe(0);
		}
	});

	it('erkennt fehlende Seiten eines einzelnen Kapitels und behält die vorhandenen', async () => {
		await downloadAll(makeSource().source);
		await storage.remove(pagePath('kavita:101', 2));
		await storage.remove(pagePath('kavita:101', 5));

		const report = await checkIntegrity({ repos, storage });

		expect(report.incomplete).toEqual([{ chapterId: 'kavita:101', missing: 2, total: 6 }]);
		expect(await repos.downloads.get('kavita:101')).toMatchObject({
			state: 'error',
			error: 'incomplete',
			unitsDone: 4
		});
		expect((await repos.pages.byChapter('kavita:101')).map((p) => p.page)).toEqual([0, 1, 3, 4]);
		expect((await repos.downloads.get('kavita:102'))?.state).toBe('complete');
	});

	it('erkennt Seiten, deren Größe nicht zum Eintrag passt', async () => {
		await downloadAll(makeSource().source);
		await storage.write(pagePath('kavita:102', 1), new Blob(['zu kurz?'.repeat(9)]));
		const report = await checkIntegrity({ repos, storage });
		expect(report.incomplete.map((c) => c.chapterId)).toEqual(['kavita:102']);
	});

	it('erkennt Kapitel, bei denen Seiteneinträge fehlen', async () => {
		await downloadAll(makeSource().source);
		await db.pages.delete(['kavita:103', 0]);
		const report = await checkIntegrity({ repos, storage });
		expect(report.incomplete).toEqual([{ chapterId: 'kavita:103', missing: 1, total: 5 }]);
		// Die Datei zu 0.bin hat nun keinen Eintrag mehr: Sie gilt als verwaist und wird entfernt.
		expect(report.orphanFiles).toBe(1);
		expect(await storage.read(pagePath('kavita:103', 0))).toBeNull();
	});

	it('nur melden, wenn mark und removeOrphans ausgeschaltet sind', async () => {
		await downloadAll(makeSource().source);
		sim.wipe();
		const report = await checkIntegrity({ repos, storage }, { mark: false, removeOrphans: false });
		expect(report.incomplete).toHaveLength(3);
		expect((await repos.downloads.get('kavita:101'))?.state).toBe('complete');
	});

	it('fasst Downloads, die noch laufen oder angehalten sind, nicht an', async () => {
		await downloadAll(makeSource().source);
		await repos.downloads.update('kavita:101', { state: 'paused' });
		sim.wipe();
		const report = await checkIntegrity({ repos, storage });
		expect(report.checked).toBe(2);
		expect((await repos.downloads.get('kavita:101'))?.state).toBe('paused');
	});

	it('entfernt verwaiste Dateien und Einträge, aber keine Cover', async () => {
		await downloadAll(makeSource().source);
		// Kapitel ohne Download-Eintrag (abgebrochen, Eintrag weg).
		await storage.write(pagePath('kavita:900', 0), new Blob(['x']));
		await storage.write(pagePath('kavita:900', 1), new Blob(['y']));
		await repos.pages.put({
			chapterId: 'kavita:900',
			page: 0,
			path: pagePath('kavita:900', 0),
			bytes: 1,
			mime: 'image/png',
			width: null,
			height: null,
			isWide: false
		});
		// Nicht referenzierte Datei eines fertigen Kapitels.
		await storage.write(pagePath('kavita:101', 99), new Blob(['z']));
		// Cover liegt getrennt (eigene Ablage ohne Marke) und darf nie angefasst werden.
		const covers = await (
			await sim.root.getDirectoryHandle('v1', { create: true })
		).getDirectoryHandle('covers', { create: true });
		await (await covers.getFileHandle('series-kavita_1.bin', { create: true })).getFile();

		const report = await checkIntegrity({ repos, storage });

		expect(report).toMatchObject({ orphanFiles: 3, orphanRows: 1, incomplete: [] });
		expect(await storage.list(chapterPrefix('kavita:900'))).toEqual([]);
		expect(await storage.read(pagePath('kavita:101', 99))).toBeNull();
		expect(await repos.pages.countByChapter('kavita:900')).toBe(0);
		expect(sim.allFiles()).toContain('/v1/covers/series-kavita_1.bin');
		expect(await storage.list(chapterPrefix('kavita:101'))).toHaveLength(6);
	});

	it('räumt Reste abgebrochener Schreibvorgänge (Datei ohne Marke) weg', async () => {
		await downloadAll(makeSource().source);
		const dir = await (
			await (
				await (await sim.root.getDirectoryHandle('v1')).getDirectoryHandle('chapters')
			).getDirectoryHandle('kavita_101')
		).getDirectoryHandle('p');
		await (await dir.getFileHandle('77.bin', { create: true })).getFile();
		const report = await checkIntegrity({ repos, storage });
		expect(report.sweptPartials).toBe(1);
		expect(sim.allFiles().some((f) => f.endsWith('/77.bin'))).toBe(false);
	});
});

describe('Reparatur', () => {
	it('reiht alle unvollständigen Kapitel mit einem Aufruf neu ein und lädt genau die fehlenden Seiten', async () => {
		const first = makeSource();
		await downloadAll(first.source);
		await storage.remove(pagePath('kavita:101', 1));
		await storage.remove(chapterPrefix('kavita:102'));

		const second = makeSource();
		const engine = engineFor(second.source);
		await engine.start();
		const result = await checkAndRepair({ repos, storage }, engine);
		await engine.idle();

		expect(result.incomplete.map((c) => c.chapterId).sort()).toEqual(['kavita:101', 'kavita:102']);
		expect(result.requeued).toBe(2);
		// Genau die fehlenden Seiten: eine von 101, alle vier von 102.
		const loaded = second.fetched.map((f) => `${f.key}#${f.page}`).sort();
		expect(loaded).toEqual([
			'kavita:101#1',
			'kavita:102#0',
			'kavita:102#1',
			'kavita:102#2',
			'kavita:102#3'
		]);
		for (const key of Object.keys(PAGES)) {
			expect((await repos.downloads.get(key))?.state).toBe('complete');
		}
		// Danach ist wieder alles in Ordnung.
		expect((await checkIntegrity({ repos, storage })).incomplete).toEqual([]);
	});

	it('nach vollständigem Verlust (Wurzel gelöscht) lädt die Reparatur alles neu', async () => {
		await downloadAll(makeSource().source);
		sim.wipe();
		const again = makeSource();
		const engine = engineFor(again.source);
		await engine.start();
		await checkAndRepair({ repos, storage }, engine);
		await engine.idle();
		expect(again.fetched).toHaveLength(6 + 4 + 5);
		expect((await checkIntegrity({ repos, storage })).incomplete).toEqual([]);
	});

	it('repairIncomplete zählt nur als unvollständig markierte Kapitel', async () => {
		await downloadAll(makeSource().source);
		const engine = engineFor(makeSource().source);
		expect(await repairIncomplete({ repos }, engine)).toBe(0);
		await repos.downloads.update('kavita:101', { state: 'error', error: 'failed:ServerError' });
		expect(await repairIncomplete({ repos }, engine)).toBe(0);
	});
});
