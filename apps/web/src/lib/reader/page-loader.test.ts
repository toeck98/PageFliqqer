import { describe, expect, it } from 'vitest';
import {
	PageAbortedError,
	computeWindow,
	createPageLoader,
	megapixels,
	type PageLoaderDeps,
	type PageLoaderOptions
} from './page-loader.ts';

const flush = async (): Promise<void> => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
	await new Promise((resolve) => setTimeout(resolve, 0));
};

interface Pending {
	page: number;
	signal: AbortSignal;
	resolve(blob?: Blob): void;
	reject(error: unknown): void;
}

/** Eingespeiste Abhängigkeiten mit steuerbaren Antworten und Buchführung über lebende URLs. */
function harness(options: Partial<PageLoaderOptions> = {}, local?: PageLoaderDeps['readLocal']) {
	const pending: Pending[] = [];
	const requested: number[] = [];
	const live = new Set<string>();
	let counter = 0;
	let maxLive = 0;
	const deps: PageLoaderDeps = {
		fetchPage(_chapter, page, { signal }) {
			requested.push(page);
			return new Promise<Blob>((resolve, reject) => {
				const entry: Pending = {
					page,
					signal,
					resolve: (blob = new Blob([String(page)])) => resolve(blob),
					reject
				};
				pending.push(entry);
				signal.addEventListener('abort', () => reject(signal.reason ?? new Error('abort')), {
					once: true
				});
			});
		},
		createObjectURL() {
			const url = `blob:test/${++counter}`;
			live.add(url);
			maxLive = Math.max(maxLive, live.size);
			return url;
		},
		revokeObjectURL(url) {
			if (!live.delete(url)) throw new Error(`URL ${url} nicht (mehr) lebendig`);
		},
		readLocal: local
	};
	const loader = createPageLoader(deps, {
		chapterKey: 'kavita:1',
		pageCount: 100,
		concurrency: 100,
		...options
	});
	/** Beantwortet alle offenen, nicht abgebrochenen Anfragen. */
	const answerAll = async (): Promise<void> => {
		for (const entry of pending.splice(0)) if (!entry.signal.aborted) entry.resolve();
		await flush();
	};
	return { loader, deps, pending, requested, live, maxLive: () => maxLive, answerAll };
}

describe('Fenster', () => {
	it('umfasst die aktuelle Seite ± 2 und stutzt an den Rändern', () => {
		expect([...computeWindow([10], [], 2, 100)].sort((a, b) => a - b)).toEqual([8, 9, 10, 11, 12]);
		expect([...computeWindow([0], [], 2, 100)].sort((a, b) => a - b)).toEqual([0, 1, 2]);
		expect([...computeWindow([99], [], 2, 100)].sort((a, b) => a - b)).toEqual([97, 98, 99]);
	});

	it('nimmt im Doppelseitenmodus alle Seiten der aktuellen und der Nachbaransichten auf', () => {
		const window = computeWindow([10, 11], [6, 7, 8, 9, 12, 13, 14, 15], 1, 100);
		expect([...window].sort((a, b) => a - b)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
	});

	it('schrumpft bei sehr großen Seiten auf ± 1', async () => {
		const big = harness({ dimensionsOf: () => ({ width: 4000, height: 3000 }) }); // 12 MP
		big.loader.setFocus([10]);
		expect(big.loader.windowPages()).toEqual([9, 10, 11]);
		const small = harness({ dimensionsOf: () => ({ width: 1000, height: 1500 }) });
		small.loader.setFocus([10]);
		expect(small.loader.windowPages()).toEqual([8, 9, 10, 11, 12]);
		expect(megapixels({ width: 4000, height: 2000 })).toBe(8);
		expect(megapixels(undefined)).toBe(0);
	});

	it('lehnt eine Seite außerhalb des Fensters ab, statt sie zu laden', async () => {
		const { loader, requested } = harness();
		loader.setFocus([10]);
		await expect(loader.request(50)).rejects.toBeInstanceOf(PageAbortedError);
		expect(requested).not.toContain(50);
		await expect(loader.request(-1)).rejects.toBeInstanceOf(RangeError);
		await expect(loader.request(100)).rejects.toBeInstanceOf(RangeError);
	});
});

describe('Laden und Vorladen', () => {
	it('lädt die aktuelle Seite zuerst, danach Nachbarn nach Abstand, vorwärts vor rückwärts', () => {
		const { loader, requested } = harness({ concurrency: 1 });
		loader.setFocus([10]);
		// concurrency 1: nur die erste Anfrage läuft
		expect(requested).toEqual([10]);
	});

	it('startet bei mehr Plätzen in der Reihenfolge Nähe vor Ferne', () => {
		const { loader, requested } = harness();
		loader.setFocus([10]);
		expect(requested).toEqual([10, 11, 9, 12, 8]);
	});

	it('liefert die Objekt-URL und ruft fetch pro Seite nur einmal auf', async () => {
		const { loader, requested, answerAll } = harness();
		loader.setFocus([5]);
		const url = loader.request(5);
		await answerAll();
		expect(await url).toMatch(/^blob:test\//);
		expect(loader.state(5)).toMatchObject({ status: 'ready' });
		loader.setFocus([5]); // erneut: keine neuen Anfragen
		await loader.request(5);
		expect(requested.filter((p) => p === 5)).toHaveLength(1);
	});

	it('begrenzt die Zahl gleichzeitiger Anfragen, drängelt aber die angeforderte Seite vor', async () => {
		const { loader, requested, answerAll } = harness({ concurrency: 2 });
		loader.setFocus([10]);
		expect(requested).toEqual([10, 11]);
		await answerAll();
		expect(requested).toEqual([10, 11, 9, 12]);
	});

	it('fragt zuerst den lokalen Speicher und holt nur Fehlendes aus dem Netz', async () => {
		const local = async (_c: string, page: number) =>
			page === 5 ? new Blob(['lokal']) : undefined;
		const { loader, requested, answerAll } = harness({}, local);
		loader.setFocus([5]);
		await answerAll();
		expect(loader.state(5).status).toBe('ready');
		expect(requested).not.toContain(5);
		expect(requested).toContain(6);
	});

	it('meldet Fehler je Seite und wiederholt sie nur auf ausdrückliche Anforderung', async () => {
		const { loader, pending, requested, answerAll } = harness();
		loader.setFocus([5]);
		const failing = loader.request(5);
		pending.find((p) => p.page === 5)?.reject(new Error('Netz'));
		await expect(failing).rejects.toThrow('Netz');
		expect(loader.state(5).status).toBe('error');
		loader.setFocus([5]); // kein automatischer Wiederholungsversuch
		expect(requested.filter((p) => p === 5)).toHaveLength(1);
		const again = loader.request(5);
		await answerAll();
		await expect(again).resolves.toMatch(/^blob:/);
		expect(requested.filter((p) => p === 5)).toHaveLength(2);
	});

	it('benachrichtigt Beobachter bei jeder Zustandsänderung', async () => {
		const { loader, answerAll } = harness();
		const seen: number[] = [];
		const off = loader.subscribe((page) => seen.push(page));
		loader.setFocus([5]);
		await answerAll();
		expect(seen).toContain(5);
		off();
		const before = seen.length;
		loader.setFocus([50]);
		expect(seen).toHaveLength(before);
	});
});

describe('Speichergrenze (FR-207, NFR-02)', () => {
	it('lässt die Zahl lebender Objekt-URLs nie über die Fenstergröße steigen', async () => {
		const h = harness();
		let maxWindow = 0;
		for (let page = 0; page < 100; page++) {
			h.loader.setFocus([page]);
			maxWindow = Math.max(maxWindow, h.loader.windowSize());
			await h.answerAll();
			expect(h.live.size).toBeLessThanOrEqual(h.loader.windowSize());
			expect(h.loader.liveCount()).toBe(h.live.size);
		}
		expect(maxWindow).toBe(5);
		expect(h.maxLive()).toBeLessThanOrEqual(5);
	});

	it('gilt auch im Doppelseitenmodus mit den Seiten der Nachbaransichten', async () => {
		const h = harness({ radius: 0 });
		for (let first = 0; first < 98; first += 2) {
			const extra = [first - 2, first - 1, first + 2, first + 3];
			h.loader.setFocus([first, first + 1], extra);
			await h.answerAll();
			expect(h.live.size).toBeLessThanOrEqual(h.loader.windowSize());
			expect(h.loader.windowSize()).toBeLessThanOrEqual(6);
		}
		expect(h.maxLive()).toBeLessThanOrEqual(6);
	});

	it('widerruft die URL einer Seite sofort, wenn sie das Fenster verlässt', async () => {
		const h = harness();
		h.loader.setFocus([10]);
		await h.answerAll();
		const url = h.loader.state(8).url as string;
		expect(h.live.has(url)).toBe(true);
		h.loader.setFocus([12]); // Fenster 10..14: Seiten 8 und 9 fallen heraus
		expect(h.live.has(url)).toBe(false);
		expect(h.loader.state(8).status).toBe('idle');
		expect(h.loader.state(9).status).toBe('idle');
	});

	it('erzeugt keine URL für eine Antwort, die erst nach dem Verlassen des Fensters eintrifft', async () => {
		// fetch, der das Abbruchsignal ignoriert
		const live = new Set<string>();
		let created = 0;
		const resolvers: Array<() => void> = [];
		const loader = createPageLoader(
			{
				fetchPage: () => new Promise<Blob>((resolve) => resolvers.push(() => resolve(new Blob()))),
				createObjectURL: () => {
					created++;
					const url = `blob:x/${created}`;
					live.add(url);
					return url;
				},
				revokeObjectURL: (url) => void live.delete(url)
			},
			{ chapterKey: 'kavita:1', pageCount: 100, radius: 0 }
		);
		loader.setFocus([10]);
		loader.setFocus([50]);
		resolvers.shift()?.(); // Antwort für Seite 10 kommt zu spät
		await flush();
		expect(created).toBe(0);
		expect(live.size).toBe(0);
	});

	it('dispose widerruft alle URLs und bricht laufende Anfragen ab', async () => {
		const h = harness();
		h.loader.setFocus([10]);
		await h.answerAll();
		h.loader.setFocus([20]); // neue Anfragen laufen
		expect(h.pending.length).toBeGreaterThan(0);
		const open = h.pending.map((p) => p.signal);
		h.loader.setFocus([10]);
		await h.answerAll();
		expect(h.live.size).toBeGreaterThan(0);
		h.loader.setFocus([11]);
		h.loader.dispose();
		expect(h.live.size).toBe(0);
		expect(h.loader.liveCount()).toBe(0);
		expect(open.every((s) => s.aborted)).toBe(true);
		await expect(h.loader.request(11)).rejects.toBeInstanceOf(PageAbortedError);
		h.loader.setFocus([3]); // nach dispose wirkungslos
		expect(h.loader.windowSize()).toBe(0);
		h.loader.dispose(); // idempotent
	});
});

describe('Überholte Anfragen', () => {
	it('bricht beim schnellen Durchblättern Anfragen für verlassene Seiten ab', async () => {
		const h = harness({ radius: 1 });
		const started: Record<number, AbortSignal> = {};
		const wrapped = h.deps.fetchPage;
		h.deps.fetchPage = (c, page, o) => {
			started[page] = o.signal;
			return wrapped(c, page, o);
		};
		// 20 Seiten im Sturm, ohne dass eine Antwort eintrifft
		for (let page = 0; page < 20; page++) h.loader.setFocus([page]);
		// Nach dem Sturm sind nur noch Anfragen im Fenster 18..20 offen
		for (const [page, signal] of Object.entries(started)) {
			const inWindow = Number(page) >= 18 && Number(page) <= 20;
			expect(signal.aborted).toBe(!inWindow);
		}
		// Aus verlassenen Fenstern wird nach dem Sturm nichts mehr angefragt
		const startedBefore = h.requested.length;
		await h.answerAll();
		const late = h.requested.slice(startedBefore);
		expect(late.every((p) => p >= 18)).toBe(true);
	});

	it('führt zu keiner Anfrage für Seiten, die verlassen wurden, bevor ein Platz frei wurde', async () => {
		const h = harness({ concurrency: 1, radius: 2 });
		h.loader.setFocus([10]); // Seite 10 läuft, 11/9/12/8 warten
		h.loader.setFocus([40]); // alles Alte verlassen
		await h.answerAll();
		const touchedOld = h.requested.filter((p) => p >= 8 && p <= 12 && p !== 10);
		expect(touchedOld).toEqual([]);
		expect(h.requested).toContain(40);
	});

	it('lässt eine abgebrochene Anfrage für den Aufrufer als PageAbortedError enden', async () => {
		const { loader } = harness();
		loader.setFocus([10]);
		const result = loader.request(10);
		loader.setFocus([60]);
		await expect(result).rejects.toBeInstanceOf(PageAbortedError);
	});
});
