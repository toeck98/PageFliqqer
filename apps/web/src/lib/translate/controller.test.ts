import { describe, expect, it } from 'vitest';
import { mergeBlocks } from './blocks.ts';
import { createTranslateController, type ChapterContext } from './controller.ts';
import type { SaveInput, StoredTranslation } from './store.ts';
import { TranslateError, type Block, type PageResponse, type TranslateRequest } from './types.ts';

const block = (id: string, x: number, y: number): Block => ({
	id,
	bbox: { x, y, w: 0.2, h: 0.1 },
	kind: 'speech',
	original: `o-${id}`,
	translated: `t-${id}`
});

const ctx = (extra: Partial<ChapterContext> = {}): ChapterContext => ({
	chapterKey: 'kavita:101',
	chapterId: 101,
	targetLang: 'de',
	sourceLang: '',
	extractPdf: false,
	glossary: [],
	...extra
});

interface Pending {
	request: TranslateRequest;
	signal: AbortSignal | undefined;
	resolve(response: PageResponse | Error): void;
}

function rig(options: { online?: boolean; stored?: Record<string, StoredTranslation> } = {}) {
	const requests: Pending[] = [];
	const saved: SaveInput[] = [];
	const db = new Map<string, StoredTranslation>(Object.entries(options.stored ?? {}));
	let online = options.online ?? true;
	const controller = createTranslateController({
		client: {
			translate: (request, signal) =>
				new Promise<PageResponse>((resolve, reject) => {
					const pending: Pending = {
						request,
						signal,
						resolve: (value) => (value instanceof Error ? reject(value) : resolve(value))
					};
					signal?.addEventListener('abort', () => reject(new TranslateError('aborted')));
					requests.push(pending);
				})
		},
		store: {
			load: async (chapter, page, lang) => db.get(`${chapter}|${page}|${lang}`),
			save: async (input) => {
				saved.push(input);
				const key = `${input.chapterKey}|${input.page}|${input.targetLang}`;
				const existing = db.get(key);
				const next: StoredTranslation = {
					blocks: mergeBlocks(existing?.blocks ?? [], input.blocks),
					fullPage: input.fullPage || existing?.fullPage === true,
					provider: input.provider,
					model: input.model,
					createdAt: input.now
				};
				db.set(key, next);
				return next;
			}
		},
		isOnline: () => online,
		now: () => 1000
	});
	const answer = (index: number, blocks: Block[], cached = false) =>
		requests[index]?.resolve({
			page: { width: 100, height: 100 },
			blocks,
			provider: 'fake',
			model: 'fake-1',
			cached
		});
	return {
		controller,
		requests,
		saved,
		db,
		answer,
		setOnline: (value: boolean) => (online = value)
	};
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Tippen auf eine Blase (mode=point)', () => {
	it('fragt den Dienst mit Punkt und Namensliste, speichert und liefert den Block', async () => {
		const { controller, requests, answer, saved } = rig();
		controller.open(ctx({ glossary: [{ source: 'Taro', target: 'Taro' }], sourceLang: 'ja' }));
		const result = controller.point(2, { x: 0.3, y: 0.2 });
		await tick();
		expect(requests).toHaveLength(1);
		expect(requests[0]?.request).toEqual({
			chapterId: 101,
			page: 2,
			targetLang: 'de',
			sourceLang: 'ja',
			mode: 'point',
			point: { x: 0.3, y: 0.2 },
			glossary: [{ source: 'Taro', target: 'Taro' }]
		});
		expect(controller.pending()).toHaveLength(1);
		answer(0, [block('a', 0.25, 0.15)]);
		expect(await result).toMatchObject({ kind: 'translated', cached: false });
		expect(saved[0]).toMatchObject({ page: 2, fullPage: false, provider: 'fake' });
		expect(controller.blocksOf(2).map((b) => b.id)).toEqual(['a']);
		expect(controller.pending()).toHaveLength(0);
	});

	it('ein zweiter Tipp auf dieselbe Blase löst keine neue Anfrage aus (FR-803)', async () => {
		const { controller, requests, answer } = rig();
		controller.open(ctx());
		const first = controller.point(0, { x: 0.3, y: 0.2 });
		await tick();
		answer(0, [block('a', 0.25, 0.15)]);
		await first;
		const again = await controller.point(0, { x: 0.28, y: 0.18 });
		expect(again.kind).toBe('existing');
		expect(requests).toHaveLength(1);
	});

	it('Blasen einer Seite sammeln sich', async () => {
		const { controller, answer } = rig();
		controller.open(ctx());
		const first = controller.point(0, { x: 0.3, y: 0.2 });
		await tick();
		answer(0, [block('a', 0.25, 0.15)]);
		await first;
		const second = controller.point(0, { x: 0.7, y: 0.7 });
		await tick();
		answer(1, [block('b', 0.65, 0.65)]);
		await second;
		expect(controller.blocksOf(0).map((b) => b.id)).toEqual(['a', 'b']);
		expect(controller.isFullPage(0)).toBe(false);
	});

	it('der gespeicherte Bestand zeigt sich ohne Netz und ohne Anfrage', async () => {
		const stored: StoredTranslation = {
			blocks: [block('a', 0.25, 0.15)],
			fullPage: false,
			provider: 'fake',
			model: 'fake-1',
			createdAt: 1
		};
		const { controller, requests } = rig({ online: false, stored: { 'kavita:101|4|de': stored } });
		controller.open(ctx());
		const result = await controller.point(4, { x: 0.3, y: 0.2 });
		expect(result).toMatchObject({ kind: 'existing' });
		expect(requests).toHaveLength(0);
	});

	it('ohne Netz und ohne Bestand: Fehler offline, keine Anfrage', async () => {
		const { controller, requests } = rig({ online: false });
		controller.open(ctx());
		expect(await controller.point(0, { x: 0.5, y: 0.5 })).toEqual({
			kind: 'failed',
			error: 'offline'
		});
		expect(controller.failure()).toEqual({ page: 0, kind: 'offline' });
		expect(requests).toHaveLength(0);
	});

	it('dieselbe Stelle, die gerade angefragt wird, startet keine zweite Anfrage', async () => {
		const { controller, requests } = rig();
		controller.open(ctx());
		void controller.point(0, { x: 0.5, y: 0.5 });
		await tick();
		expect(await controller.point(0, { x: 0.51, y: 0.5 })).toEqual({ kind: 'busy' });
		expect(requests).toHaveLength(1);
	});

	it('keine Blöcke in der Antwort: leer, nichts gespeichert', async () => {
		const { controller, answer, saved } = rig();
		controller.open(ctx());
		const result = controller.point(0, { x: 0.5, y: 0.5 });
		await tick();
		answer(0, []);
		expect(await result).toEqual({ kind: 'empty' });
		expect(saved).toHaveLength(0);
	});

	it('Dienstfehler werden als Fehlerart gemeldet und bleiben abrufbar', async () => {
		const { controller, requests } = rig();
		controller.open(ctx());
		const result = controller.point(1, { x: 0.5, y: 0.5 });
		await tick();
		requests[0]?.resolve(new TranslateError('limit', 429));
		expect(await result).toEqual({ kind: 'failed', error: 'limit' });
		expect(controller.failure()).toEqual({ page: 1, kind: 'limit' });
		controller.clearFailure();
		expect(controller.failure()).toBeUndefined();
	});

	it('Kapitel ohne Dienstkennung (andere Quelle): nicht übersetzbar', async () => {
		const { controller, requests } = rig();
		controller.open(ctx({ chapterId: undefined }));
		expect(await controller.point(0, { x: 0.5, y: 0.5 })).toEqual({
			kind: 'failed',
			error: 'disabled'
		});
		expect(requests).toHaveLength(0);
	});
});

describe('Blättern und Kapitelwechsel', () => {
	it('cancelAll bricht laufende Anfragen ab und räumt den Ladezustand auf (FR-801)', async () => {
		const { controller, requests, saved } = rig();
		controller.open(ctx());
		const result = controller.point(0, { x: 0.5, y: 0.5 });
		await tick();
		expect(controller.pending()).toHaveLength(1);
		controller.cancelAll();
		expect(requests[0]?.signal?.aborted).toBe(true);
		expect(controller.pending()).toHaveLength(0);
		expect(await result).toEqual({ kind: 'cancelled' });
		expect(saved).toHaveLength(0);
		expect(controller.failure()).toBeUndefined();
	});

	it('eine späte Antwort eines früheren Kapitels wird verworfen', async () => {
		const { controller, answer, saved } = rig();
		controller.open(ctx());
		const result = controller.point(0, { x: 0.5, y: 0.5 });
		await tick();
		controller.open(ctx({ chapterKey: 'kavita:102', chapterId: 102 }));
		answer(0, [block('a', 0.45, 0.45)]);
		expect(await result).toEqual({ kind: 'cancelled' });
		expect(saved).toHaveLength(0);
		expect(controller.blocksOf(0)).toEqual([]);
	});

	it('Zielsprache wechseln: anderer Bestand, laufende Anfragen verfallen', async () => {
		const { controller, answer } = rig();
		controller.open(ctx());
		const first = controller.point(0, { x: 0.5, y: 0.5 });
		await tick();
		answer(0, [block('a', 0.45, 0.45)]);
		await first;
		expect(controller.blocksOf(0)).toHaveLength(1);
		controller.update({ targetLang: 'en' });
		expect(controller.blocksOf(0)).toEqual([]);
	});

	it('Namensliste ändern: gilt für die nächste Anfrage, Bestand bleibt', async () => {
		const { controller, requests, answer } = rig();
		controller.open(ctx());
		const first = controller.point(0, { x: 0.2, y: 0.2 });
		await tick();
		answer(0, [block('a', 0.15, 0.15)]);
		await first;
		controller.update({ glossary: [{ source: 'A', target: 'B' }] });
		expect(controller.blocksOf(0)).toHaveLength(1);
		void controller.point(0, { x: 0.8, y: 0.8 });
		await tick();
		expect(requests[1]?.request.glossary).toEqual([{ source: 'A', target: 'B' }]);
	});
});

describe('Bereich und ganze Seite', () => {
	it('region: sendet das Rechteck und speichert ohne fullPage', async () => {
		const { controller, requests, answer, saved } = rig();
		controller.open(ctx());
		const region = { x: 0.1, y: 0.1, w: 0.5, h: 0.4 };
		const result = controller.region(3, region);
		await tick();
		expect(requests[0]?.request).toMatchObject({ mode: 'region', region });
		answer(0, [block('a', 0.15, 0.15), block('b', 0.3, 0.3)]);
		await result;
		expect(saved[0]?.fullPage).toBe(false);
		expect(controller.blocksOf(3)).toHaveLength(2);
	});

	it('page: speichert als ganze Seite; eine zweite Anfrage rechnet nicht neu (FR-807)', async () => {
		const { controller, requests, answer } = rig();
		controller.open(ctx());
		const result = controller.page(0);
		await tick();
		answer(0, [block('a', 0.15, 0.15)]);
		await result;
		expect(controller.isFullPage(0)).toBe(true);
		const again = await controller.page(0);
		expect(again.kind).toBe('existing');
		expect(requests).toHaveLength(1);
	});

	it('page: bereits einzeln übersetzte Blasen werden nicht verdoppelt', async () => {
		const { controller, answer } = rig();
		controller.open(ctx());
		const single = controller.point(0, { x: 0.2, y: 0.2 });
		await tick();
		answer(0, [block('a', 0.15, 0.15)]);
		await single;
		const whole = controller.page(0);
		await tick();
		answer(1, [block('a', 0.15, 0.15), block('b', 0.6, 0.6)]);
		await whole;
		expect(controller.blocksOf(0).map((b) => b.id)).toEqual(['a', 'b']);
	});

	it('auf einer ganz übersetzten Seite braucht ein Tipp ohne Block keine Anfrage', async () => {
		const stored: StoredTranslation = {
			blocks: [block('a', 0.1, 0.1)],
			fullPage: true,
			provider: 'fake',
			model: 'fake-1',
			createdAt: 1
		};
		const { controller, requests } = rig({ stored: { 'kavita:101|0|de': stored } });
		controller.open(ctx());
		expect(await controller.point(0, { x: 0.9, y: 0.9 })).toEqual({ kind: 'empty' });
		expect(requests).toHaveLength(0);
	});

	it('zwei Seiten (Doppelseitenmodus) laufen unabhängig voneinander', async () => {
		const { controller, requests, answer } = rig();
		controller.open(ctx());
		const both = Promise.all([controller.page(4), controller.page(5)]);
		await tick();
		expect(requests.map((r) => r.request.page)).toEqual([4, 5]);
		answer(0, [block('a', 0.1, 0.1)]);
		answer(1, [block('b', 0.1, 0.1)]);
		const results = await both;
		expect(results.map((r) => r.kind)).toEqual(['translated', 'translated']);
	});

	it('PDF-Kapitel senden extractPdf', async () => {
		const { controller, requests } = rig();
		controller.open(ctx({ extractPdf: true }));
		void controller.page(0);
		await tick();
		expect(requests[0]?.request.extractPdf).toBe(true);
	});
});

describe('Benachrichtigung', () => {
	it('Beobachter erfahren von Ladezustand und Ergebnis, und können sich abmelden', async () => {
		const { controller, answer } = rig();
		let count = 0;
		const stop = controller.subscribe(() => count++);
		controller.open(ctx());
		const result = controller.point(0, { x: 0.5, y: 0.5 });
		await tick();
		const afterStart = count;
		expect(afterStart).toBeGreaterThan(0);
		answer(0, [block('a', 0.45, 0.45)]);
		await result;
		expect(count).toBeGreaterThan(afterStart);
		stop();
		const settled = count;
		controller.clearFailure();
		controller.cancelAll();
		expect(count).toBe(settled);
	});
});
