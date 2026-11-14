// Ablauf der Übersetzung im Reader (T-704, T-705, T-709, Flow F-04): reine Logik mit eingespeisten
// Abhängigkeiten, ohne DOM und ohne Svelte.
//
// Der Controller kennt für das geöffnete Kapitel den Bestand an übersetzten Blöcken je Seite und
//  - beantwortet einen Tipp zuerst aus dem Bestand (kein zweiter Aufruf für dieselbe Blase, FR-803),
//  - fragt sonst den Dienst (mode point, region oder page), führt das Ergebnis in den Bestand ein und speichert es,
//  - bricht laufende Anfragen ab, wenn der Leser blättert (FR-801), und verwirft Antworten eines früheren Kapitels.
// Der Auth Key kommt nicht vor: Der Client setzt ihn selbst in den Header.

import { blockAt, blocksInRegion } from './blocks.ts';
import type { StoredTranslation, SaveInput } from './store.ts';
import {
	isTranslateError,
	type Bbox,
	type Block,
	type GlossaryEntry,
	type PagePoint,
	type PageResponse,
	type TranslateErrorKind,
	type TranslateMode,
	type TranslateRequest
} from './types.ts';

export interface ControllerDeps {
	client: { translate(request: TranslateRequest, signal?: AbortSignal): Promise<PageResponse> };
	store: {
		load(
			chapterKey: string,
			page: number,
			targetLang: string
		): Promise<StoredTranslation | undefined>;
		save(input: SaveInput): Promise<StoredTranslation>;
	};
	isOnline(): boolean;
	now(): number;
}

export interface ChapterContext {
	chapterKey: string;
	/** Kennung beim Dienst (Ganzzahl); fehlt sie, ist das Kapitel nicht übersetzbar. */
	chapterId: number | undefined;
	targetLang: string;
	sourceLang: string;
	extractPdf: boolean;
	glossary: readonly GlossaryEntry[];
}

export interface PendingRequest {
	id: number;
	page: number;
	mode: TranslateMode;
	point?: PagePoint;
	region?: Bbox;
}

export type Outcome =
	/** Der Bestand hatte die Antwort schon; `block` ist der getroffene Block (bei Tipp). */
	| { kind: 'existing'; block?: Block; blocks: Block[] }
	| { kind: 'translated'; blocks: Block[]; cached: boolean }
	/** Der Dienst fand dort keinen Text. */
	| { kind: 'empty' }
	| { kind: 'failed'; error: TranslateErrorKind }
	/** Dieselbe Stelle wird gerade schon angefragt. */
	| { kind: 'busy' }
	| { kind: 'cancelled' };

interface Running extends PendingRequest {
	abort: AbortController;
}

/** Zwei Tipps näher als dieser Abstand (Anteil der Seite) gelten als dieselbe Stelle. */
const SAME_SPOT = 0.03;

export interface TranslateController {
	/** Öffnet ein Kapitel: leert den Bestand und bricht alles Laufende ab. */
	open(context: ChapterContext): void;
	/** Ändert Sprache oder Namensliste für folgende Anfragen; der Bestand der alten Sprache wird verworfen. */
	update(changes: Partial<Pick<ChapterContext, 'targetLang' | 'sourceLang' | 'glossary'>>): void;
	/** Liest den gespeicherten Bestand einer Seite in den Speicher (idempotent). */
	load(page: number): Promise<void>;
	point(page: number, point: PagePoint): Promise<Outcome>;
	region(page: number, region: Bbox): Promise<Outcome>;
	page(page: number): Promise<Outcome>;
	/** Bricht alle laufenden Anfragen ab (Blättern, Verlassen). */
	cancelAll(): void;
	blocksOf(page: number): readonly Block[];
	isFullPage(page: number): boolean;
	pending(): readonly PendingRequest[];
	/** Fehler der letzten Anfrage; bleibt, bis er gelöscht oder eine Anfrage gelingt. */
	failure(): { page: number; kind: TranslateErrorKind } | undefined;
	clearFailure(): void;
	subscribe(listener: () => void): () => void;
	dispose(): void;
}

export function createTranslateController(deps: ControllerDeps): TranslateController {
	let context: ChapterContext | undefined;
	let generation = 0;
	let nextId = 1;
	const memory = new Map<number, { blocks: Block[]; fullPage: boolean }>();
	const loading = new Map<number, Promise<void>>();
	const running = new Map<number, Running>();
	let failed: { page: number; kind: TranslateErrorKind } | undefined;
	const listeners = new Set<() => void>();

	const notify = (): void => {
		for (const listener of listeners) listener();
	};

	function abortAll(): void {
		for (const request of running.values()) request.abort.abort();
		running.clear();
	}

	async function load(page: number): Promise<void> {
		const current = context;
		if (!current || memory.has(page)) return;
		const existing = loading.get(page);
		if (existing) return existing;
		const gen = generation;
		const task = (async () => {
			try {
				const stored = await deps.store.load(current.chapterKey, page, current.targetLang);
				// Ein inzwischen geöffnetes anderes Kapitel oder eine andere Sprache gilt nicht mehr.
				if (gen !== generation || memory.has(page)) return;
				if (stored) {
					memory.set(page, { blocks: stored.blocks, fullPage: stored.fullPage });
					notify();
				}
			} catch {
				// Ein unlesbarer Speicher ist kein Grund, die Übersetzung zu sperren: es bleibt beim Dienst.
			} finally {
				loading.delete(page);
			}
		})();
		loading.set(page, task);
		return task;
	}

	/** Gemeinsamer Weg aller drei Betriebsarten. */
	async function run(
		page: number,
		mode: TranslateMode,
		extra: { point?: PagePoint; region?: Bbox }
	): Promise<Outcome> {
		const current = context;
		if (!current || current.chapterId === undefined) return { kind: 'failed', error: 'disabled' };
		if (!deps.isOnline()) return fail(page, 'offline');

		const gen = generation;
		const id = nextId++;
		const abort = new AbortController();
		running.set(id, { id, page, mode, ...extra, abort });
		failed = undefined;
		notify();

		try {
			const response = await deps.client.translate(
				{
					chapterId: current.chapterId,
					page,
					targetLang: current.targetLang,
					...(current.sourceLang ? { sourceLang: current.sourceLang } : {}),
					mode,
					...extra,
					...(current.glossary.length > 0 ? { glossary: [...current.glossary] } : {}),
					...(current.extractPdf ? { extractPdf: true } : {})
				},
				abort.signal
			);
			if (gen !== generation || abort.signal.aborted) return { kind: 'cancelled' };
			if (response.blocks.length === 0) return { kind: 'empty' };

			const saved = await deps.store.save({
				chapterKey: current.chapterKey,
				page,
				targetLang: current.targetLang,
				blocks: response.blocks,
				fullPage: mode === 'page',
				provider: response.provider,
				model: response.model,
				now: deps.now()
			});
			if (gen !== generation) return { kind: 'cancelled' };
			memory.set(page, { blocks: saved.blocks, fullPage: saved.fullPage });
			return { kind: 'translated', blocks: response.blocks, cached: response.cached };
		} catch (error) {
			if (gen !== generation) return { kind: 'cancelled' };
			if (isTranslateError(error)) {
				if (error.kind === 'aborted') return { kind: 'cancelled' };
				return fail(page, error.kind);
			}
			return fail(page, 'unavailable');
		} finally {
			running.delete(id);
			notify();
		}
	}

	function fail(page: number, kind: TranslateErrorKind): Outcome {
		failed = { page, kind };
		notify();
		return { kind: 'failed', error: kind };
	}

	return {
		open(next) {
			generation++;
			abortAll();
			memory.clear();
			loading.clear();
			failed = undefined;
			context = next;
			notify();
		},

		update(changes) {
			if (!context) return;
			const targetChanged =
				changes.targetLang !== undefined && changes.targetLang !== context.targetLang;
			const sourceChanged =
				changes.sourceLang !== undefined && changes.sourceLang !== context.sourceLang;
			const glossaryChanged =
				changes.glossary !== undefined && changes.glossary !== context.glossary;
			if (!targetChanged && !sourceChanged && !glossaryChanged) return;

			context = { ...context, ...changes };
			// Eine andere Zielsprache hat einen eigenen Bestand; laufende Anfragen gelten der alten.
			if (targetChanged) {
				generation++;
				abortAll();
				memory.clear();
				loading.clear();
			}
			notify();
		},

		load,

		async point(page, point) {
			if (!context) return { kind: 'failed', error: 'disabled' };
			await load(page);
			const known = memory.get(page);
			const hit = known ? blockAt(known.blocks, point) : undefined;
			if (hit) return { kind: 'existing', block: hit, blocks: [hit] };
			// Eine ganz übersetzte Seite hat an dieser Stelle schlicht keinen Text.
			if (known?.fullPage) return { kind: 'empty' };
			for (const request of running.values()) {
				if (
					request.page === page &&
					request.mode === 'point' &&
					request.point &&
					Math.hypot(request.point.x - point.x, request.point.y - point.y) <= SAME_SPOT
				) {
					return { kind: 'busy' };
				}
			}
			return run(page, 'point', { point });
		},

		async region(page, region) {
			if (!context) return { kind: 'failed', error: 'disabled' };
			await load(page);
			const known = memory.get(page);
			// Hat die Seite schon alles, genügt der Bestand.
			if (known?.fullPage) {
				const inside = blocksInRegion(known.blocks, region);
				return inside.length > 0 ? { kind: 'existing', blocks: inside } : { kind: 'empty' };
			}
			return run(page, 'region', { region });
		},

		async page(page) {
			if (!context) return { kind: 'failed', error: 'disabled' };
			await load(page);
			const known = memory.get(page);
			// Eine ganz übersetzte Seite wird nicht noch einmal berechnet (FR-807).
			if (known?.fullPage) return { kind: 'existing', blocks: known.blocks };
			return run(page, 'page', {});
		},

		cancelAll() {
			if (running.size === 0) return;
			abortAll();
			notify();
		},

		blocksOf: (page) => memory.get(page)?.blocks ?? [],
		isFullPage: (page) => memory.get(page)?.fullPage ?? false,
		pending: () =>
			[...running.values()].map(({ id, page, mode, point, region }) => ({
				id,
				page,
				mode,
				...(point ? { point } : {}),
				...(region ? { region } : {})
			})),
		failure: () => failed,
		clearFailure() {
			if (!failed) return;
			failed = undefined;
			notify();
		},

		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},

		dispose() {
			generation++;
			abortAll();
			listeners.clear();
			memory.clear();
			loading.clear();
			context = undefined;
		}
	};
}
