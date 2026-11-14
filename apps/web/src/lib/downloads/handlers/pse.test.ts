import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pngSize } from '../../../../../../packages/mock-opds/src/png.ts';
import { createOpdsSource, type OpdsSource } from '#lib/sources/opds.ts';
import { memoryOpdsStore, startOpdsTestEnv, type OpdsTestEnv } from '#lib/sources/opds-test-env.ts';
import { createDirectStorageClient, type StorageClient } from '#lib/storage/client.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { checkIntegrity } from '#lib/storage/integrity.ts';
import { createOpfsBackend } from '#lib/storage/opfs-backend.ts';
import { chapterPrefix, pagePath } from '#lib/storage/opfs-paths.ts';
import { createOpfsSimulation } from '#lib/storage/opfs-simulation.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import { DownloadEngine } from '../engine.ts';
import { DEFAULT_HANDLERS, selectHandler } from '../handlers.ts';
import { createPseHandler, measureInBrowser } from './pse.ts';

const CH = 'opds-kavita:101';

let env: OpdsTestEnv;
beforeAll(async () => {
	env = await startOpdsTestEnv();
});
afterAll(() => env.close());

let n = 0;
let db: ReaderDb;
let repos: Repos;
let storage: StorageClient;
beforeEach(async () => {
	db = new ReaderDb(`pse-handler-${n++}`);
	repos = createRepos(db);
	storage = createDirectStorageClient(createOpfsBackend(createOpfsSimulation().root));
	await fetch(`${env.opdsBase}/__mock/reset`, { method: 'POST' });
});
afterEach(async () => {
	db.close();
	await db.delete();
});

/** Wie measureInBrowser, aber ohne Browser: liest die Maße aus dem PNG-Kopf. */
const measurePng = async (blob: Blob) => pngSize(new Uint8Array(await blob.arrayBuffer()));

async function setup(source?: OpdsSource) {
	const opds =
		source ??
		createOpdsSource({
			id: 'opds-kavita',
			name: 'Kavita',
			flavor: 'kavita',
			proxyPrefix: '/opds/kavita',
			authHeaders: () => ({ 'x-api-key': env.apiKey }),
			store: createRepoStoreFor(),
			fetch: env.fetch
		});
	await opds.catalog.load('/opds/kavita/series/1');
	const engine = new DownloadEngine({
		repos,
		storage,
		sourceFor: () => opds,
		isOnline: () => true,
		now: () => Date.now(),
		sleep: async () => undefined,
		handlers: { ...DEFAULT_HANDLERS, pse: createPseHandler(measurePng) }
	});
	await engine.start();
	return { opds, engine };
}

function createRepoStoreFor() {
	const memory = memoryOpdsStore();
	// Die Engine liest Kapitel aus repos; die Einheit liegt im Arbeitsspeicher der Quelle.
	return {
		...memory.store,
		putUnits: async (units: Parameters<typeof memory.store.putUnits>[0], now: number) => {
			await memory.store.putUnits(units, now);
			await repos.chapters.putMany(
				units.map((u) => ({
					id: u.key,
					volumeId: u.volumeKey,
					seriesId: u.seriesKey,
					libraryId: u.libraryKey,
					number: '',
					title: u.title,
					pages: u.pages,
					format: 'image' as const,
					fetchedAt: now
				}))
			);
		}
	};
}

describe('Handlerwahl', () => {
	it('Bilder aus OPDS laufen über den PSE-Handler, alles andere nach Inhaltsart', () => {
		expect(selectHandler(DEFAULT_HANDLERS, { kind: 'opds' }, 'image')).toBe(DEFAULT_HANDLERS.pse);
		expect(selectHandler(DEFAULT_HANDLERS, { kind: 'kavita' }, 'image')).toBe(
			DEFAULT_HANDLERS.image
		);
		expect(selectHandler(DEFAULT_HANDLERS, { kind: 'opds' }, 'epub')).toBe(DEFAULT_HANDLERS.epub);
	});

	it('measureInBrowser meldet null, wenn der Browser kein createImageBitmap hat', async () => {
		expect(await measureInBrowser(new Blob(['x']))).toBeNull();
	});
});

describe('PSE-Download (FR-905)', () => {
	it('lädt alle Seiten, misst die Maße und erkennt die breite Seite', async () => {
		const { engine } = await setup();
		await engine.enqueue(CH, { origin: 'manual' });
		await engine.idle();

		const record = await repos.downloads.get(CH);
		expect(record).toMatchObject({
			state: 'complete',
			unitsTotal: 30,
			unitsDone: 30,
			kind: 'image'
		});
		const rows = await repos.pages.byChapter(CH);
		expect(rows).toHaveLength(30);
		expect(rows[0]).toMatchObject({ width: 600, height: 900, isWide: false, mime: 'image/png' });
		const wide = rows.filter((r) => r.isWide);
		expect(wide.map((r) => r.page)).toEqual([14]);
		expect(wide[0]).toMatchObject({ width: 1200, height: 900 });
		// Heruntergeladene Einheiten zeigen sich in der Integritätsprüfung wie Kavita-Kapitel.
		const report = await checkIntegrity({ repos, storage });
		expect(report).toMatchObject({ checked: 1, incomplete: [], orphanFiles: 0, orphanRows: 0 });
		// FR-906: Herunterladen verändert den Lesestand auf dem Server nicht.
		expect(env.opds.progressWrites).toEqual([]);
		// Kein Schlüssel in einer vom Client angefragten Adresse.
		expect(env.seen.every((u) => !u.includes(env.apiKey))).toBe(true);
	});

	it('setzt seitengenau fort: fehlende Seiten werden nachgeladen, vorhandene nicht', async () => {
		const { engine, opds } = await setup();
		await engine.enqueue(CH, { origin: 'manual' });
		await engine.idle();
		await storage.remove(pagePath(CH, 5));
		await repos.pages.removeMany([[CH, 5]]);
		await repos.downloads.update(CH, { state: 'queued' });
		expect(await storage.list(chapterPrefix(CH))).toHaveLength(29);

		env.seen.length = 0;
		const again = new DownloadEngine({
			repos,
			storage,
			sourceFor: () => opds,
			isOnline: () => true,
			now: () => Date.now(),
			sleep: async () => undefined,
			handlers: { ...DEFAULT_HANDLERS, pse: createPseHandler(measurePng) }
		});
		await again.start();
		await again.enqueue(CH, { origin: 'manual' });
		await again.idle();
		const imageCalls = env.seen.filter((u) => u.includes('/image?'));
		expect(imageCalls).toHaveLength(1);
		expect(imageCalls[0]).toContain('pageNumber=5');
		expect(await storage.list(chapterPrefix(CH))).toHaveLength(30);
	});
});
