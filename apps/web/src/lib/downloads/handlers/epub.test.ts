import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	DEFAULT_KEY,
	createMockKavita
} from '../../../../../../packages/mock-kavita/src/server.ts';
import { localRef, resourceHash } from '#lib/epub/resources.ts';
import { EMBEDDED_KEY, HOST, resourceUrl } from '#lib/epub/test-fixtures.ts';
import { NotFoundError, ServerError } from '#lib/sources/errors.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import { createKavitaSource } from '#lib/sources/kavita.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import { createDirectStorageClient, type StorageClient } from '#lib/storage/client.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { checkIntegrity } from '#lib/storage/integrity.ts';
import { createOpfsBackend } from '#lib/storage/opfs-backend.ts';
import { chapterPrefix, epubPagePath, epubResourcePath } from '#lib/storage/opfs-paths.ts';
import { createOpfsSimulation } from '#lib/storage/opfs-simulation.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import { DownloadEngine } from '../engine.ts';
import { DEFAULT_HANDLERS, type HandlerContext } from '../handlers.ts';
import { epubHandler } from './epub.ts';

const CH = 'kavita:401';

let counter = 0;
let db: ReaderDb;
let repos: Repos;
let storage: StorageClient;

beforeEach(() => {
	db = new ReaderDb(`epub-handler-${counter++}`);
	repos = createRepos(db);
	storage = createDirectStorageClient(createOpfsBackend(createOpfsSimulation().root));
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const mock = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
let base = '';
beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());

/** Zählt Abrufe je Ressource und Seite. */
function counting(source: ContentSource) {
	const resourceCalls: string[] = [];
	const pageCalls: number[] = [];
	const wrapped: ContentSource = {
		...source,
		fetchBookPage: (key, page, options) => (
			pageCalls.push(page),
			source.fetchBookPage(key, page, options)
		),
		fetchBookResource: (key, file, options) => (
			resourceCalls.push(file),
			source.fetchBookResource(key, file, options)
		)
	};
	return { source: wrapped, resourceCalls, pageCalls };
}

function engineFor(source: ContentSource, concurrency = 3) {
	return new DownloadEngine({
		repos,
		storage,
		sourceFor: () => source,
		isOnline: () => true,
		now: () => Date.now(),
		sleep: async () => undefined,
		concurrency
	});
}

async function mirrorEpub(key: string, pages: number) {
	await repos.chapters.putMany([
		{
			id: key,
			volumeId: 'kavita:15',
			seriesId: 'kavita:5',
			libraryId: 'kavita:2',
			number: '1',
			title: 'Testbuch',
			pages,
			format: 'epub',
			fetchedAt: 1
		}
	]);
}

const ctxFor = (source: ContentSource): HandlerContext => ({
	source,
	storage,
	repos,
	now: () => 1_700_000_000_000
});

const signal = () => new AbortController().signal;

/** Synthetische Quelle: jede Seite nutzt "shared.png" und ihr eigenes Bild; kleine Verzögerung für Parallelität. */
function syntheticSource(pages: number, extra: { gone?: string[]; fail?: Set<string> } = {}) {
	const base = createFakeSource({ id: 'kavita' });
	const resourceCalls: string[] = [];
	let inFlight = 0;
	let maxInFlight = 0;
	const source: ContentSource = {
		...base,
		bookInfo: async (key) => ({
			key,
			seriesKey: 'kavita:5',
			volumeKey: 'kavita:15',
			libraryKey: 'kavita:2',
			title: 'Synthetisch',
			pages
		}),
		fetchBookPage: async (_key, page) =>
			[
				`<div class="book-content"><div class="reading-section"><p id="p${page}">Seite ${page}</p>`,
				`<img src="${resourceUrl('shared.png')}">`,
				`<img src="${resourceUrl(`Images/s${page}.png`)}">`,
				...(extra.gone ?? []).map((f) => `<img src="${resourceUrl(f)}">`),
				'</div></div>'
			].join(''),
		fetchBookResource: async (_key, file) => {
			resourceCalls.push(file);
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			try {
				await new Promise((r) => setTimeout(r, 5));
				if (extra.gone?.includes(file)) throw new NotFoundError(`fehlt: ${file}`);
				if (extra.fail?.has(file)) throw new ServerError(`kaputt: ${file}`);
				return new Blob([`bytes von ${file}`], { type: file.endsWith('.png') ? 'image/png' : '' });
			} finally {
				inFlight--;
			}
		}
	};
	return { source, resourceCalls, maxInFlight: () => maxInFlight };
}

describe('epubHandler (T-507, FR-506)', () => {
	it('ist als Handler für epub registriert', () => {
		expect(epubHandler.kind).toBe('epub');
		expect(DEFAULT_HANDLERS.epub).toBe(epubHandler);
	});

	it('lädt alle Seiten und die Ressourcen eines Buchs über die Engine (Mock-Kavita)', async () => {
		const { source, resourceCalls, pageCalls } = counting(
			createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY })
		);
		await mirrorEpub(CH, 5);
		const engine = engineFor(source);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();

		expect(await repos.downloads.get(CH)).toMatchObject({
			state: 'complete',
			unitsTotal: 5,
			unitsDone: 5
		});
		expect([...pageCalls].sort()).toEqual([0, 1, 2, 3, 4]);
		// Jede der fünf Seiten zeigt dasselbe Bild: es wird nur einmal geladen und gespeichert.
		expect(resourceCalls).toEqual(['cover.svg']);
		const resources = await repos.epubResources.byChapter(CH);
		expect(resources).toHaveLength(1);
		expect(resources[0]).toMatchObject({
			chapterId: CH,
			file: 'cover.svg',
			mime: 'image/svg+xml',
			path: epubResourcePath(CH, await resourceHash('cover.svg'))
		});
		expect(await repos.pages.countByChapter(CH)).toBe(5);

		// Abnahme FR-506: im Flugmodus liegt alles lokal, mit Bildern.
		const files = (await storage.list(chapterPrefix(CH))).map((f) => f.path);
		expect(files.filter((p) => p.includes('/epub/res/'))).toHaveLength(1);
		expect(files.filter((p) => p.includes('/epub/pages/'))).toHaveLength(5);
		const resource = await storage.read(resources[0]?.path as string, 'image/svg+xml');
		expect(await resource?.text()).toContain('<svg');
	});

	it('speichert Seiten ohne Host und Image-only-Schlüssel, mit lokalen Verweisen', async () => {
		const { source } = counting(
			createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY })
		);
		await mirrorEpub(CH, 5);
		const engine = engineFor(source);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();

		for (let page = 0; page < 5; page++) {
			const html = await (await storage.read(epubPagePath(CH, page), 'text/html'))?.text();
			expect(html, `Seite ${page}`).toBeTruthy();
			expect(html).not.toContain('book-resources');
			expect(html).not.toMatch(/apikey/i);
			expect(html).not.toContain('127.0.0.1');
			expect(html).toContain(`src="${localRef('cover.svg')}"`);
			expect(html).toContain(`id="p-${page}-1"`);
		}
		expect(await repos.pages.get(CH, 2)).toMatchObject({ mime: 'text/html', width: null });
	});

	it('speichert eine von mehreren gleichzeitig geladenen Seiten genutzte Ressource nur einmal', async () => {
		const { source, resourceCalls, maxInFlight } = syntheticSource(6);
		await mirrorEpub(CH, 6);
		const engine = engineFor(source, 3);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();

		expect((await repos.downloads.get(CH))?.state).toBe('complete');
		expect(resourceCalls.filter((f) => f === 'shared.png')).toHaveLength(1);
		// 6 eigene Bilder + 1 gemeinsames, jedes genau einmal.
		expect(resourceCalls).toHaveLength(7);
		expect(new Set(resourceCalls).size).toBe(7);
		expect(maxInFlight()).toBeGreaterThan(1); // es lief tatsächlich parallel
		const rows = await repos.epubResources.byChapter(CH);
		expect(rows).toHaveLength(7);
		const files = await storage.list(chapterPrefix(CH));
		expect(files.filter((f) => f.path.includes('/epub/res/'))).toHaveLength(7);
	});

	it('zählt jede Byte genau einmal (Fortschritt = belegter Speicher)', async () => {
		const { source } = syntheticSource(4);
		await mirrorEpub(CH, 4);
		const engine = engineFor(source, 3);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		const record = await repos.downloads.get(CH);
		expect(record?.bytes).toBe(await storage.usage(chapterPrefix(CH)));
	});

	it('legt das Kapitel samt Format epub und Seitenzahl lokal an', async () => {
		const { source } = syntheticSource(3);
		const prepared = await epubHandler.prepare(ctxFor(source), CH, { signal: signal() });
		expect(prepared).toMatchObject({ total: 3, done: 0, doneBytes: 0, missing: [0, 1, 2] });
		expect(await repos.chapters.get(CH)).toMatchObject({
			id: CH,
			format: 'epub',
			pages: 3,
			title: 'Synthetisch',
			seriesId: 'kavita:5'
		});
	});

	it('setzt seitengenau fort und lädt vorhandene Ressourcen nicht erneut', async () => {
		const first = syntheticSource(4);
		const ctx = ctxFor(first.source);
		const prepared = await epubHandler.prepare(ctx, CH, { signal: signal() });
		let bytes = 0;
		bytes += await prepared.run(0, { signal: signal() });
		bytes += await prepared.run(1, { signal: signal() });
		expect(first.resourceCalls.sort()).toEqual(['Images/s0.png', 'Images/s1.png', 'shared.png']);

		const second = syntheticSource(4);
		const resumed = await epubHandler.prepare(ctxFor(second.source), CH, { signal: signal() });
		expect(resumed).toMatchObject({ total: 4, done: 2, missing: [2, 3], doneBytes: bytes });
		await resumed.run(2, { signal: signal() });
		await resumed.run(3, { signal: signal() });
		// Nur die neuen Bilder; shared.png blieb lokal.
		expect(second.resourceCalls.sort()).toEqual(['Images/s2.png', 'Images/s3.png']);
	});

	it('zählt eine Seite ohne passende Datei nicht als vorhanden', async () => {
		const { source } = syntheticSource(3);
		const prepared = await epubHandler.prepare(ctxFor(source), CH, { signal: signal() });
		await prepared.run(0, { signal: signal() });
		await storage.remove(epubPagePath(CH, 0));
		const again = await epubHandler.prepare(ctxFor(source), CH, { signal: signal() });
		expect(again.missing).toEqual([0, 1, 2]);
	});

	it('überspringt Ressourcen, die der Server nicht kennt (404), und versucht sie nicht erneut', async () => {
		const { source, resourceCalls } = syntheticSource(3, { gone: ['fehlt.png'] });
		await mirrorEpub(CH, 3);
		const engine = engineFor(source, 1);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect((await repos.downloads.get(CH))?.state).toBe('complete');
		expect(resourceCalls.filter((f) => f === 'fehlt.png')).toHaveLength(1);
		expect(await repos.epubResources.get(CH, 'fehlt.png')).toBeUndefined();
		expect(await repos.pages.countByChapter(CH)).toBe(3);
	});

	it('lässt den Schritt bei anderen Fehlern scheitern und schreibt die Seite dann nicht', async () => {
		const { source } = syntheticSource(2, { fail: new Set(['Images/s1.png']) });
		const prepared = await epubHandler.prepare(ctxFor(source), CH, { signal: signal() });
		await expect(prepared.run(1, { signal: signal() })).rejects.toBeInstanceOf(ServerError);
		expect(await repos.pages.get(CH, 1)).toBeUndefined();
		expect(await storage.read(epubPagePath(CH, 1))).toBeNull();
		// Die gemeinsame Ressource, die gelang, bleibt gespeichert; die Seite wird beim nächsten Lauf neu versucht.
		expect(await repos.epubResources.get(CH, 'shared.png')).toBeDefined();
		const again = await epubHandler.prepare(ctxFor(source), CH, { signal: signal() });
		expect(again.missing).toEqual([0, 1]);
	});

	it('lädt und speichert keine Adressen mit Schlüssel aus fremden Kapiteln oder fremden Hosts', async () => {
		// Adressen mit fremder Kapitelkennung und eingebettetem Schlüssel werden nicht gespeichert und nicht geladen.
		const base = createFakeSource({ id: 'kavita' });
		const calls: string[] = [];
		const source: ContentSource = {
			...base,
			bookInfo: async (key) => ({
				key,
				seriesKey: 'kavita:5',
				volumeKey: 'kavita:15',
				libraryKey: 'kavita:2',
				title: 'x',
				pages: 1
			}),
			fetchBookPage: async () =>
				`<img src="${resourceUrl('x.png', { chapter: '999' })}"><img src="https://evil.example/t.png">`,
			fetchBookResource: async (_k, file) => (calls.push(file), new Blob(['x']))
		};
		const prepared = await epubHandler.prepare(ctxFor(source), CH, { signal: signal() });
		await prepared.run(0, { signal: signal() });
		expect(calls).toEqual([]);
		const html = await (await storage.read(epubPagePath(CH, 0), 'text/html'))?.text();
		expect(html).not.toContain(EMBEDDED_KEY);
		expect(html).not.toContain(HOST);
	});

	it('besteht die Integritätsprüfung und wird mit dem Kapitel gelöscht (Löschen, epubResources)', async () => {
		const { source } = syntheticSource(3);
		await mirrorEpub(CH, 3);
		const engine = engineFor(source);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();

		const report = await checkIntegrity({ repos, storage });
		expect(report.incomplete).toEqual([]);
		expect(report.checked).toBe(1);
		expect(report.orphanFiles).toBe(0);

		// Fehlt eine Ressource auf dem Datenträger, meldet die Prüfung das Kapitel.
		const record = (await repos.epubResources.byChapter(CH))[0];
		await storage.remove(record?.path as string);
		const broken = await checkIntegrity({ repos, storage }, { mark: false });
		expect(broken.incomplete.map((c) => c.chapterId)).toEqual([CH]);

		await engine.remove(CH);
		expect(await repos.epubResources.byChapter(CH)).toEqual([]);
		expect(await storage.list(chapterPrefix(CH))).toEqual([]);
	});
});
