import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	NotFoundError,
	OfflineError,
	ServerError,
	UnauthorizedError
} from '#lib/sources/errors.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource, ReadableUnit } from '#lib/sources/types.ts';
import { QuotaExceededError } from '#lib/storage/backend.ts';
import { createDirectStorageClient, type StorageClient } from '#lib/storage/client.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createOpfsBackend } from '#lib/storage/opfs-backend.ts';
import { chapterPrefix, pagePath } from '#lib/storage/opfs-paths.ts';
import { createOpfsSimulation, type OpfsSimulation } from '#lib/storage/opfs-simulation.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { ChapterRecord } from '#lib/storage/schema.ts';
import { DownloadEngine, backoffDelay, type EngineDeps, type EngineStatus } from './engine.ts';
import type { HandlerMap } from './handlers.ts';

const CH = 'kavita:101';
const chapter = (n: number) => `kavita:${n}`;

let counter = 0;
let db: ReaderDb;
let repos: Repos;
let sim: OpfsSimulation;
let storage: StorageClient;

beforeEach(() => {
	db = new ReaderDb(`engine-${counter++}`);
	repos = createRepos(db);
	sim = createOpfsSimulation();
	storage = createDirectStorageClient(createOpfsBackend(sim.root));
});
afterEach(async () => {
	db.close();
	await db.delete();
});

interface Deferred {
	promise: Promise<void>;
	resolve(): void;
}
function deferred(): Deferred {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => (resolve = r));
	return { promise, resolve };
}

/** Wartet auf `promise`, bricht aber wie ein echter Abruf bei abort ab. */
function abortable(promise: Promise<void>, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) return reject(new DOMException('', 'AbortError'));
		signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')), {
			once: true
		});
		promise.then(resolve, reject);
	});
}

/** Tick-Warten, damit angestoßene Arbeit durchlaufen kann, ohne auf Zeit zu setzen. */
const settle = async (ticks = 30) => {
	for (let i = 0; i < ticks; i++) await new Promise((r) => setTimeout(r, 0));
};

interface Behaviour {
	pages?: Record<string, number>;
	/** Wird vor jedem Seitenabruf gefragt; kann blockieren oder werfen. */
	onFetch?(chapterKey: string, page: number, signal: AbortSignal): Promise<void> | void;
	format?: ReadableUnit['format'];
}

function makeSource(behaviour: Behaviour = {}) {
	const fetched: { key: string; page: number }[] = [];
	/** Wert von extractPdf je Aufruf (undefined, wenn nicht gesetzt). */
	const describeExtractPdf: (boolean | undefined)[] = [];
	const fetchExtractPdf: (boolean | undefined)[] = [];
	let inFlight = 0;
	let maxInFlight = 0;
	const base = createFakeSource({ id: 'kavita', capabilities: { pageDimensions: true } });
	const source: ContentSource = {
		...base,
		describeUnit: async (key, options) => {
			describeExtractPdf.push(options?.extractPdf);
			options?.signal?.throwIfAborted();
			const pages = behaviour.pages?.[key] ?? 30;
			return {
				key,
				seriesKey: 'kavita:1',
				volumeKey: 'kavita:11',
				libraryKey: 'kavita:1',
				format: behaviour.format ?? 'image',
				pages,
				title: `Kapitel ${key}`,
				dimensions: options?.includeDimensions
					? Array.from({ length: pages }, (_, page) => ({
							page,
							width: 100 + page,
							height: 200,
							isWide: page === 3
						}))
					: undefined
			};
		},
		fetchPage: async (key, page, options) => {
			fetchExtractPdf.push(options?.extractPdf);
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			try {
				await behaviour.onFetch?.(key, page, options?.signal ?? new AbortController().signal);
				options?.signal?.throwIfAborted();
				fetched.push({ key, page });
				return new Blob([`${key}#${page}`], { type: 'image/png' });
			} finally {
				inFlight--;
			}
		}
	};
	return {
		source,
		fetched,
		describeExtractPdf,
		fetchExtractPdf,
		maxInFlight: () => maxInFlight
	};
}

function makeEngine(
	source: ContentSource,
	extra: Partial<EngineDeps> & { online?: { value: boolean } } = {}
) {
	const sleeps: number[] = [];
	const online = extra.online ?? { value: true };
	const engine = new DownloadEngine({
		repos,
		storage,
		sourceFor: () => source,
		isOnline: () => online.value,
		now: () => Date.now(),
		sleep: async (ms, signal) => {
			sleeps.push(ms);
			signal.throwIfAborted();
		},
		...extra
	});
	return { engine, sleeps, online };
}

const record = (key = CH) => repos.downloads.get(key);

/** Legt Kapitelangaben wie die Bibliotheksspiegelung an, damit enqueue nicht ins Netz muss. */
async function mirrorChapter(
	key: string,
	pages: number,
	format: ChapterRecord['format'] = 'image'
) {
	await repos.chapters.putMany([
		{
			id: key,
			volumeId: 'kavita:11',
			seriesId: 'kavita:1',
			libraryId: 'kavita:1',
			number: key.split(':')[1] as string,
			title: `Kapitel ${key}`,
			pages,
			format,
			fetchedAt: 1
		}
	]);
}

describe('Warteschlange und Download eines Kapitels', () => {
	it('lädt alle Seiten, legt Metadaten an und markiert das Kapitel als vollständig', async () => {
		const { source, fetched } = makeSource({ pages: { [CH]: 12 } });
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 12);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();

		const d = await record();
		expect(d).toMatchObject({
			state: 'complete',
			kind: 'image',
			unitsTotal: 12,
			unitsDone: 12,
			origin: 'manual',
			error: null
		});
		expect(d?.completedAt).toBeGreaterThan(0);
		expect(d?.bytes).toBeGreaterThan(0);
		expect(fetched).toHaveLength(12);

		const pages = await repos.pages.byChapter(CH);
		expect(pages.map((p) => p.page)).toEqual([...Array(12).keys()]);
		expect(pages[3]).toMatchObject({
			path: pagePath(CH, 3),
			mime: 'image/png',
			width: 103,
			height: 200,
			isWide: true
		});
		expect(await storage.list(chapterPrefix(CH))).toHaveLength(12);
		expect(await (await storage.read(pagePath(CH, 5)))?.text()).toBe(`${CH}#5`);
		expect((await repos.chapters.get(CH))?.pages).toBe(12);
	});

	it('lädt höchstens drei Seiten gleichzeitig', async () => {
		const gate = deferred();
		const { source, maxInFlight } = makeSource({
			onFetch: (_k, _p, signal) => abortable(gate.promise, signal)
		});
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 30);
		await engine.start();
		await engine.enqueue(CH);
		await settle();
		expect(maxInFlight()).toBe(3);
		gate.resolve();
		await engine.idle();
		expect(maxInFlight()).toBe(3);
		expect((await record())?.state).toBe('complete');
	});

	it('erhöht unitsDone und bytes nach jeder Seite', async () => {
		const seen: number[] = [];
		const { source } = makeSource({
			pages: { [CH]: 6 },
			onFetch: async () => {
				seen.push((await record())?.unitsDone ?? -1);
			}
		});
		const { engine } = makeEngine(source, { concurrency: 1 });
		await mirrorChapter(CH, 6);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(seen).toEqual([0, 1, 2, 3, 4, 5]);
	});

	it('fragt ohne lokalen Katalogeintrag die Quelle (A-16), mit Eintrag nicht', async () => {
		const { source } = makeSource({ pages: { [CH]: 4 } });
		const { engine } = makeEngine(source);
		const created = await engine.enqueue(CH);
		expect(created).toMatchObject({ seriesId: 'kavita:1', volumeId: 'kavita:11', unitsTotal: 4 });

		let described = 0;
		const counting: ContentSource = {
			...source,
			describeUnit: (...args) => (described++, source.describeUnit(...args))
		};
		const second = makeEngine(counting).engine;
		await mirrorChapter(chapter(102), 5);
		await second.enqueue(chapter(102));
		expect(described).toBe(0);
	});

	it('bearbeitet nach Anlegezeit, automatisch Vorgeladenes zuletzt', async () => {
		const { source, fetched } = makeSource({ pages: {} });
		const { engine } = makeEngine(source, { concurrency: 1 });
		for (const n of [1, 2, 3, 4]) await mirrorChapter(chapter(n), 2);
		await engine.enqueue(chapter(1), { origin: 'ahead' });
		await engine.enqueue(chapter(2), { origin: 'manual' });
		await engine.enqueue(chapter(3), { origin: 'list' });
		await engine.enqueue(chapter(4), { origin: 'list' });
		await engine.start();
		await engine.idle();
		expect([...new Set(fetched.map((f) => f.key))]).toEqual([
			chapter(2),
			chapter(3),
			chapter(4),
			chapter(1)
		]);
	});

	it('wertet beim erneuten Einreihen die stärkere Herkunft und das Anpinnen auf', async () => {
		const { source } = makeSource();
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 2);
		await engine.enqueue(CH, { origin: 'ahead' });
		await engine.enqueue(CH, { origin: 'list', pinned: true });
		expect(await record()).toMatchObject({ origin: 'list', pinned: true });
		await engine.enqueue(CH, { origin: 'ahead' });
		expect((await record())?.origin).toBe('list');
		await engine.enqueue(CH, { origin: 'manual' });
		expect((await record())?.origin).toBe('manual');
	});

	it('meldet Inhaltsarten ohne Handler als Fehler', async () => {
		const { source, fetched } = makeSource();
		// Ohne Handler für epub (der Standard hat seit T-507 einen): leere Handler-Zuordnung.
		const { engine } = makeEngine(source, { handlers: {} });
		await mirrorChapter(CH, 3, 'epub');
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(await record()).toMatchObject({ state: 'error', error: 'unsupported:epub' });
		expect(fetched).toEqual([]);
	});

	it('nutzt einen eingebauten Handler je Inhaltsart', async () => {
		const run: number[] = [];
		const handlers: HandlerMap = {
			pdf: {
				kind: 'pdf',
				prepare: async () => ({
					total: 3,
					done: 0,
					doneBytes: 0,
					missing: [0, 1, 2],
					run: async (step) => (run.push(step), 10)
				})
			}
		};
		const { source } = makeSource();
		const { engine } = makeEngine(source, { handlers });
		await mirrorChapter(CH, 3, 'pdf');
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(run.sort()).toEqual([0, 1, 2]);
		expect(await record()).toMatchObject({ state: 'complete', bytes: 30, kind: 'pdf' });
	});
});

describe('PDF-Kapitel (FR-401, D-07)', () => {
	it('lädt ein PDF seitenweise mit extractPdf und speichert es als Inhaltsart pdf', async () => {
		const { source, fetched, describeExtractPdf, fetchExtractPdf } = makeSource({
			pages: { [CH]: 5 },
			format: 'pdf'
		});
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 5, 'pdf');
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();

		expect(await record()).toMatchObject({
			state: 'complete',
			kind: 'pdf',
			unitsTotal: 5,
			unitsDone: 5,
			error: null
		});
		expect(fetched.map((f) => f.page).sort()).toEqual([0, 1, 2, 3, 4]);
		// Beschreibung und jede Seite gehen mit extractPdf=true an die Quelle.
		expect(describeExtractPdf).toEqual([true]);
		expect(fetchExtractPdf).toEqual([true, true, true, true, true]);
		expect((await repos.chapters.get(CH))?.format).toBe('pdf');
		const pages = await repos.pages.byChapter(CH);
		expect(pages).toHaveLength(5);
		expect(await storage.list(chapterPrefix(CH))).toHaveLength(5);
	});

	it('setzt einen unterbrochenen PDF-Download an der fehlenden Seite fort', async () => {
		const { source, fetched, fetchExtractPdf } = makeSource({ pages: { [CH]: 4 }, format: 'pdf' });
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 4, 'pdf');
		// Seiten 0 und 1 liegen schon vor.
		for (const page of [0, 1]) {
			const path = pagePath(CH, page);
			const bytes = await storage.write(path, new Blob(['x']));
			await repos.pages.put({
				chapterId: CH,
				page,
				path,
				bytes,
				mime: 'image/png',
				width: null,
				height: null,
				isWide: false
			});
		}
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(fetched.map((f) => f.page).sort()).toEqual([2, 3]);
		expect(fetchExtractPdf).toEqual([true, true]);
		expect(await record()).toMatchObject({ state: 'complete', unitsDone: 4 });
	});

	it('Bild-Kapitel gehen ohne extractPdf an die Quelle', async () => {
		const { source, describeExtractPdf, fetchExtractPdf } = makeSource({ pages: { [CH]: 2 } });
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 2);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(describeExtractPdf).toEqual([undefined]);
		expect(fetchExtractPdf).toEqual([undefined, undefined]);
	});
});

describe('Wiederaufnahme (FR-302, FR-303)', () => {
	/** Eine Quelle, die nach `limit` erfolgreichen Abrufen hängt, bis der Abruf abgebrochen wird. */
	function stallingSource(limit: number) {
		let served = 0;
		return makeSource({
			onFetch: async (_key, _page, signal) => {
				if (served >= limit) {
					await new Promise<void>((_, reject) =>
						signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
					);
				}
				served++;
			}
		});
	}

	it('lädt nach Abbruch bei 16 von 30 Seiten und Neustart genau die fehlenden 14', async () => {
		const first = stallingSource(16);
		const run1 = makeEngine(first.source);
		await mirrorChapter(CH, 30);
		await run1.engine.start();
		await run1.engine.enqueue(CH);
		await settle();
		expect(first.fetched).toHaveLength(16);
		expect((await record())?.unitsDone).toBe(16);
		await run1.engine.dispose();
		expect((await record())?.state).toBe('queued');
		expect(await repos.pages.countByChapter(CH)).toBe(16);

		// Neustart der App: neue Engine, gleiche Datenbank und gleicher Speicher.
		const second = makeSource();
		const run2 = makeEngine(second.source);
		await run2.engine.start();
		await run2.engine.idle();
		expect(second.fetched.map((f) => f.page).sort((a, b) => a - b)).toEqual(
			Array.from({ length: 14 }, (_, i) => 16 + i)
		);
		expect(await record()).toMatchObject({ state: 'complete', unitsDone: 30 });
		expect(await storage.list(chapterPrefix(CH))).toHaveLength(30);
	});

	it('setzt auch nach hartem Beenden (Zustand "läuft" in der Datenbank) fort', async () => {
		const first = stallingSource(16);
		const run1 = makeEngine(first.source);
		await mirrorChapter(CH, 30);
		await run1.engine.start();
		await run1.engine.enqueue(CH);
		await settle();
		// Prozess weg: nichts wird zurückgeschrieben.
		expect((await record())?.state).toBe('running');

		const second = makeSource();
		const run2 = makeEngine(second.source);
		await run2.engine.start();
		await run2.engine.idle();
		expect(second.fetched).toHaveLength(14);
		expect((await record())?.state).toBe('complete');
		await run1.engine.dispose();
	});

	it('lädt Seiten nach, deren Datei fehlt oder deren Eintrag fehlt', async () => {
		const { source } = makeSource({ pages: { [CH]: 5 } });
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 5);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();

		await storage.remove(pagePath(CH, 1)); // Datei weg, Eintrag da
		await db.pages.delete([CH, 3]); // Eintrag weg, Datei da
		await repos.downloads.update(CH, { state: 'queued' });

		const again = makeSource({ pages: { [CH]: 5 } });
		const engine2 = makeEngine(again.source).engine;
		await engine2.start();
		await engine2.idle();
		expect(again.fetched.map((f) => f.page).sort()).toEqual([1, 3]);
		expect((await record())?.state).toBe('complete');
	});

	it('pausiert beim Wechsel in den Hintergrund und setzt bei Rückkehr fort', async () => {
		const gate = deferred();
		let blockFrom = 10;
		const { source, fetched } = makeSource({
			onFetch: async (_k, page, signal) => {
				if (page >= blockFrom) await abortable(gate.promise, signal);
			}
		});
		const { engine } = makeEngine(source);
		const statuses: EngineStatus[] = [];
		engine.subscribe((s) => statuses.push(s));
		await mirrorChapter(CH, 30);
		await engine.start();
		await engine.enqueue(CH);
		await settle();
		engine.setForeground(false);
		await engine.idle();
		expect(engine.status().halts).toEqual(['foreground']);
		expect((await record())?.state).toBe('queued');
		const before = fetched.length;
		await settle();
		expect(fetched.length).toBe(before);

		blockFrom = 1000;
		gate.resolve();
		engine.setForeground(true);
		await engine.idle();
		expect(engine.status().halts).toEqual([]);
		expect((await record())?.state).toBe('complete');
		expect(statuses.some((s) => s.halts.includes('foreground'))).toBe(true);
	});
});

describe('Fehler und Wiederholungen (FR-302)', () => {
	it('wiederholt eine Seite bis zu fünfmal mit wachsendem Abstand und gelingt dann', async () => {
		let failures = 0;
		const { source, fetched } = makeSource({
			pages: { [CH]: 3 },
			onFetch: (_k, page) => {
				if (page === 1 && failures < 5) {
					failures++;
					throw new ServerError('Proxy');
				}
			}
		});
		const { engine, sleeps } = makeEngine(source, { concurrency: 1 });
		await mirrorChapter(CH, 3);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(sleeps).toEqual([1000, 2000, 4000, 8000, 16000]);
		expect(fetched.map((f) => f.page)).toEqual([0, 1, 2]);
		expect((await record())?.state).toBe('complete');
	});

	it('gibt nach fünf Wiederholungen auf und markiert das Kapitel als fehlerhaft', async () => {
		let tries = 0;
		let broken = true;
		const { source } = makeSource({
			pages: { [CH]: 3 },
			onFetch: (_k, page) => {
				if (page === 1 && broken) {
					tries++;
					throw new ServerError('Proxy');
				}
			}
		});
		const { engine, sleeps } = makeEngine(source, { concurrency: 1 });
		await mirrorChapter(CH, 3);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(tries).toBe(6);
		expect(sleeps).toHaveLength(5);
		expect(await record()).toMatchObject({
			state: 'error',
			error: 'failed:ServerError',
			unitsDone: 1
		});
		// "Wiederholen" setzt bei der fehlenden Seite fort.
		broken = false;
		await engine.retry(CH);
		await engine.idle();
		expect((await record())?.state).toBe('complete');
	});

	it('wiederholt 404 nicht', async () => {
		let tries = 0;
		const { source } = makeSource({
			pages: { [CH]: 2 },
			onFetch: () => {
				tries++;
				throw new NotFoundError('weg');
			}
		});
		const { engine } = makeEngine(source, { concurrency: 1 });
		await mirrorChapter(CH, 2);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(tries).toBe(1);
		expect(await record()).toMatchObject({ state: 'error', error: 'not-found' });
	});

	it('hält bei 401 die ganze Warteschlange an, bis der Nutzer fortsetzt', async () => {
		let denied = true;
		const { source, fetched } = makeSource({
			pages: { [CH]: 2, [chapter(102)]: 2 },
			onFetch: () => {
				if (denied) throw new UnauthorizedError('Key');
			}
		});
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 2);
		await mirrorChapter(chapter(102), 2);
		await engine.start();
		await engine.enqueue(CH);
		await engine.enqueue(chapter(102));
		await engine.idle();
		expect(engine.status().halts).toEqual(['auth']);
		expect(await record()).toMatchObject({ state: 'paused', error: 'unauthorized' });
		expect((await record(chapter(102)))?.state).toBe('queued');
		expect(fetched).toEqual([]);

		denied = false;
		await engine.resumeAll();
		await engine.idle();
		expect((await record())?.state).toBe('complete');
		expect((await record(chapter(102)))?.state).toBe('complete');
	});

	it('hält bei Speicherknappheit an und meldet sie', async () => {
		const { source } = makeSource({ pages: { [CH]: 10 } });
		const failing: StorageClient = {
			...storage,
			write: async (path, blob) => {
				if (path.endsWith('/p/4.bin')) throw new QuotaExceededError();
				return storage.write(path, blob);
			}
		};
		const { engine } = makeEngine(source, { storage: failing, concurrency: 1 });
		await mirrorChapter(CH, 10);
		await mirrorChapter(chapter(102), 2);
		await engine.start();
		await engine.enqueue(CH);
		await engine.enqueue(chapter(102));
		await engine.idle();
		expect(engine.status().halts).toEqual(['quota']);
		expect(await record()).toMatchObject({ state: 'paused', error: 'quota', unitsDone: 4 });
		// Das nächste Kapitel wird nicht angefangen.
		expect((await record(chapter(102)))?.state).toBe('queued');

		// Der Nutzer schafft Platz und setzt fort: Es fehlen nur die Seiten ab 4.
		const ok = makeSource({ pages: { [CH]: 10 } });
		const second = makeEngine(ok.source);
		await second.engine.start();
		await second.engine.resumeAll();
		await second.engine.idle();
		expect(
			ok.fetched
				.filter((f) => f.key === CH)
				.map((f) => f.page)
				.sort((a, b) => a - b)
		).toEqual([4, 5, 6, 7, 8, 9]);
	});
});

describe('Speicherbudget vor dem Download (FR-616)', () => {
	it('hält die Warteschlange an und meldet es, wenn das Aufräumen nicht reicht', async () => {
		const { source, fetched } = makeSource({ pages: { [CH]: 4 } });
		const { engine } = makeEngine(source, { beforeJob: async () => 'over-budget' });
		await mirrorChapter(CH, 4);
		await mirrorChapter(chapter(102), 2);
		await engine.start();
		await engine.enqueue(CH);
		await engine.enqueue(chapter(102));
		await engine.idle();
		expect(engine.status().halts).toEqual(['quota']);
		expect(await record()).toMatchObject({ state: 'paused', error: 'quota' });
		// Nichts wurde geladen, das nächste Kapitel nicht angefangen.
		expect(fetched).toEqual([]);
		expect((await record(chapter(102)))?.state).toBe('queued');
	});

	it('lädt nach "Fortsetzen", sobald das Budget wieder reicht', async () => {
		const { source } = makeSource({ pages: { [CH]: 3 } });
		let verdict: 'ok' | 'over-budget' = 'over-budget';
		const { engine } = makeEngine(source, { beforeJob: async () => verdict });
		await mirrorChapter(CH, 3);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect((await record())?.state).toBe('paused');
		verdict = 'ok';
		await engine.resumeAll();
		await engine.idle();
		expect((await record())?.state).toBe('complete');
		expect(engine.status().halts).toEqual([]);
	});

	it('ein Fehler der Prüfung verhindert den Download nicht', async () => {
		const { source } = makeSource({ pages: { [CH]: 2 } });
		const { engine } = makeEngine(source, {
			beforeJob: async () => {
				throw new Error('Schätzung fehlgeschlagen');
			}
		});
		await mirrorChapter(CH, 2);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect((await record())?.state).toBe('complete');
	});
});

describe('Offline', () => {
	it('beginnt ohne Netz nichts und startet, sobald das Netz zurück ist', async () => {
		const { source, fetched } = makeSource({ pages: { [CH]: 4 } });
		const online = { value: false };
		const { engine } = makeEngine(source, { online });
		await mirrorChapter(CH, 4);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(fetched).toEqual([]);
		expect(engine.status().halts).toEqual(['offline']);
		expect((await record())?.state).toBe('queued');

		online.value = true;
		engine.setOnline(true);
		await engine.idle();
		expect((await record())?.state).toBe('complete');
	});

	it('hält an, wenn mitten im Kapitel das Netz verschwindet', async () => {
		const online = { value: true };
		const { source } = makeSource({
			pages: { [CH]: 20 },
			onFetch: (_k, page) => {
				if (page >= 6) {
					online.value = false;
					throw new OfflineError('kein Netz');
				}
			}
		});
		const { engine, sleeps } = makeEngine(source, { online, concurrency: 1 });
		await mirrorChapter(CH, 20);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(engine.status().halts).toEqual(['offline']);
		expect(sleeps).toEqual([]);
		expect(await record()).toMatchObject({ state: 'queued', unitsDone: 6, error: null });
	});

	it('wiederholt einen einzelnen Netzfehler bei vorhandenem Netz', async () => {
		let once = true;
		const { source } = makeSource({
			pages: { [CH]: 2 },
			onFetch: () => {
				if (once) {
					once = false;
					throw new OfflineError('Aussetzer');
				}
			}
		});
		const { engine, sleeps } = makeEngine(source, { concurrency: 1 });
		await mirrorChapter(CH, 2);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		expect(sleeps).toEqual([1000]);
		expect((await record())?.state).toBe('complete');
	});
});

describe('Pausieren, Fortsetzen, Abbrechen', () => {
	it('pausiert ein laufendes Kapitel und setzt es später bei der ersten fehlenden Seite fort', async () => {
		const gate = deferred();
		let hold = true;
		const { source, fetched } = makeSource({
			onFetch: async (_k, page, signal) => {
				if (hold && page >= 8) await abortable(gate.promise, signal);
			}
		});
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 30);
		await engine.start();
		await engine.enqueue(CH);
		await settle();
		await engine.pause(CH);
		expect((await record())?.state).toBe('paused');
		await engine.idle();
		const done = fetched.length;
		expect(done).toBeLessThan(30);

		hold = false;
		gate.resolve();
		await engine.resume(CH);
		await engine.idle();
		expect((await record())?.state).toBe('complete');
		// Keine Seite doppelt.
		expect(new Set(fetched.map((f) => f.page)).size).toBe(fetched.length);
	});

	it('pausiert die ganze Warteschlange und setzt sie fort', async () => {
		const { source, fetched } = makeSource({ pages: { [CH]: 2 } });
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 2);
		await engine.start();
		engine.pauseAll();
		await engine.enqueue(CH);
		await settle();
		expect(fetched).toEqual([]);
		expect(engine.status().halts).toEqual(['user']);
		await engine.resumeAll();
		await engine.idle();
		expect((await record())?.state).toBe('complete');
	});

	it('bricht ab und löscht Dateien und Einträge gemeinsam', async () => {
		const gate = deferred();
		const { source } = makeSource({
			onFetch: async (_k, page, signal) => {
				if (page >= 6) await abortable(gate.promise, signal);
			}
		});
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 30);
		await engine.start();
		await engine.enqueue(CH);
		await settle();
		expect(await storage.list(chapterPrefix(CH))).not.toHaveLength(0);
		await engine.cancel(CH);
		gate.resolve();
		await engine.idle();
		expect(await record()).toBeUndefined();
		expect(await repos.pages.countByChapter(CH)).toBe(0);
		expect(await storage.list(chapterPrefix(CH))).toEqual([]);
		expect(sim.allFiles()).toEqual([]);
	});

	it('remove löscht auch fertige Kapitel, cancel lässt sie in Ruhe', async () => {
		const { source } = makeSource({ pages: { [CH]: 3 } });
		const { engine } = makeEngine(source);
		await mirrorChapter(CH, 3);
		await engine.start();
		await engine.enqueue(CH);
		await engine.idle();
		await engine.cancel(CH);
		expect((await record())?.state).toBe('complete');
		await engine.remove(CH);
		expect(await record()).toBeUndefined();
		expect(await storage.list(chapterPrefix(CH))).toEqual([]);
	});
});

describe('backoffDelay', () => {
	it('verdoppelt und begrenzt', () => {
		expect([1, 2, 3, 4, 5].map((n) => backoffDelay(n))).toEqual([1000, 2000, 4000, 8000, 16000]);
		expect(backoffDelay(10)).toBe(30_000);
		expect(backoffDelay(3, 100, 250)).toBe(250);
	});
});
