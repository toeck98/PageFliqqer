// Seitenlader mit begrenztem Fenster (T-202, D-10, FR-207, NFR-02).
//
// Liefert zu den Seiten eines Kapitels Objekt-URLs und hält davon höchstens so viele am Leben, wie das
// Fenster um die aktuelle Ansicht groß ist:
//  - Das Fenster ist die aktuelle Ansicht ± `radius` Seiten (Standard 2, bei sehr großen Seiten 1) und
//    enthält im Doppelseitenmodus zusätzlich alle Seiten der Nachbaransichten (`extra`).
//  - Nachbarn werden im Hintergrund vorgeladen, die aktuelle Seite zuerst.
//  - Verlässt eine Seite das Fenster, wird ihre Anfrage abgebrochen (AbortController) beziehungsweise
//    ihre Objekt-URL sofort widerrufen. Eine Antwort, die erst nach dem Verlassen des Fensters eintrifft,
//    wird verworfen, ohne eine URL zu erzeugen.
//  - Alle Abhängigkeiten werden eingespeist; für P3 gibt es den Hook `readLocal` (OPFS), der vor dem
//    Netz gefragt wird.
//
// Der Auth Key kommt hier nicht vor; die Quelle setzt ihn selbst.

import type { ContentKey } from '#lib/sources/keys.ts';

export const DEFAULT_WINDOW_RADIUS = 2;
export const LARGE_WINDOW_RADIUS = 1;
/** Seiten ab dieser Pixelzahl (in Megapixeln) gelten als sehr groß. */
export const LARGE_PAGE_MEGAPIXELS = 8;
export const DEFAULT_CONCURRENCY = 3;

export interface PageLoaderDeps {
	/** Holt eine Seite aus dem Netz (ContentSource.fetchPage). Muss auf `signal` reagieren. */
	fetchPage(chapterKey: ContentKey, page: number, options: { signal: AbortSignal }): Promise<Blob>;
	createObjectURL(blob: Blob): string;
	revokeObjectURL(url: string): void;
	/** Lokaler Speicher (ab P3: OPFS). Liefert null oder undefined, wenn die Seite nicht lokal liegt. */
	readLocal?(
		chapterKey: ContentKey,
		page: number,
		options: { signal: AbortSignal }
	): Promise<Blob | null | undefined>;
}

export interface PageLoaderOptions {
	chapterKey: ContentKey;
	pageCount: number;
	/** Maße einer Seite, falls bekannt; steuert die Fenstergröße. */
	dimensionsOf?: (page: number) => { width: number; height: number } | undefined;
	radius?: number;
	largeRadius?: number;
	largeMegapixels?: number;
	/** Wie viele Seiten gleichzeitig geladen werden. */
	concurrency?: number;
}

export type PageStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface PageState {
	status: PageStatus;
	/** Nur bei 'ready'. */
	url?: string;
	/** Nur bei 'error'. */
	error?: unknown;
}

/** Pixelzahl in Megapixeln; 0, wenn unbekannt. */
export function megapixels(size: { width: number; height: number } | undefined): number {
	return size ? (size.width * size.height) / 1_000_000 : 0;
}

/** Berechnet das Fenster: aktuelle Seiten ± radius, vereinigt mit `extra`, auf gültige Seiten begrenzt. */
export function computeWindow(
	current: readonly number[],
	extra: readonly number[],
	radius: number,
	pageCount: number
): Set<number> {
	const result = new Set<number>();
	const add = (page: number): void => {
		if (Number.isInteger(page) && page >= 0 && page < pageCount) result.add(page);
	};
	for (const page of current) {
		for (let p = page - radius; p <= page + radius; p++) add(p);
	}
	for (const page of extra) add(page);
	return result;
}

interface Entry {
	status: PageStatus;
	url?: string;
	error?: unknown;
	controller?: AbortController;
	/** Löst auf, sobald die URL bereitsteht; lehnt ab bei Abbruch oder Fehler. */
	promise?: Promise<string>;
}

export class PageAbortedError extends Error {
	constructor(page: number) {
		super(`Seite ${page} wurde abgebrochen`);
		this.name = 'PageAbortedError';
	}
}

export interface PageLoader {
	/**
	 * Setzt die aktuellen Seiten (eine oder zwei) und bestimmt das Fenster. `extra` sind weitere Seiten, die
	 * im Fenster bleiben sollen (Seiten der Nachbaransichten im Doppelseitenmodus).
	 */
	setFocus(current: readonly number[], extra?: readonly number[]): void;
	/** Fordert eine Seite an (setzt einen früheren Fehler zurück); gibt die Objekt-URL zurück. */
	request(page: number): Promise<string>;
	state(page: number): PageState;
	/** Zahl der lebenden Objekt-URLs. */
	liveCount(): number;
	/** Größe des aktuellen Fensters. */
	windowSize(): number;
	/** Seiten im aktuellen Fenster, aufsteigend. */
	windowPages(): number[];
	/** Meldet jede Zustandsänderung einer Seite; gibt die Abmeldung zurück. */
	subscribe(listener: (page: number) => void): () => void;
	/** Bricht alles ab und widerruft alle URLs. */
	dispose(): void;
}

export function createPageLoader(deps: PageLoaderDeps, options: PageLoaderOptions): PageLoader {
	const {
		chapterKey,
		pageCount,
		dimensionsOf,
		radius = DEFAULT_WINDOW_RADIUS,
		largeRadius = LARGE_WINDOW_RADIUS,
		largeMegapixels = LARGE_PAGE_MEGAPIXELS,
		concurrency = DEFAULT_CONCURRENCY
	} = options;

	const entries = new Map<number, Entry>();
	const listeners = new Set<(page: number) => void>();
	let inWindow = new Set<number>();
	let current: number[] = [];
	/** Reihenfolge, in der ausstehende Seiten gestartet werden. */
	let queue: number[] = [];
	let running = 0;
	let disposed = false;

	const notify = (page: number): void => {
		for (const listener of [...listeners]) listener(page);
	};

	function radiusFor(focus: readonly number[]): number {
		const large = focus.some((page) => megapixels(dimensionsOf?.(page)) > largeMegapixels);
		return large ? Math.min(radius, largeRadius) : radius;
	}

	/** Gibt Seite frei: bricht eine laufende Anfrage ab und widerruft eine vorhandene URL. */
	function release(page: number): void {
		const entry = entries.get(page);
		if (!entry) return;
		entries.delete(page);
		entry.controller?.abort();
		if (entry.url !== undefined) deps.revokeObjectURL(entry.url);
		if (entry.status !== 'idle') notify(page);
	}

	function ensure(page: number): Entry {
		let entry = entries.get(page);
		if (!entry) {
			entry = { status: 'idle' };
			entries.set(page, entry);
		}
		return entry;
	}

	function start(page: number): void {
		const entry = ensure(page);
		const controller = new AbortController();
		entry.status = 'loading';
		entry.controller = controller;
		running++;
		let resolveUrl!: (url: string) => void;
		let rejectUrl!: (reason: unknown) => void;
		entry.promise = new Promise<string>((resolve, reject) => {
			resolveUrl = resolve;
			rejectUrl = reject;
		});
		// Ein nie abgefragtes Versprechen darf keine "unhandled rejection" auslösen.
		entry.promise.catch(() => undefined);
		notify(page);

		void (async () => {
			try {
				const { signal } = controller;
				// Ohne lokalen Speicher beginnt der Abruf sofort (kein Umweg über die Mikrotask-Schlange).
				let blob = deps.readLocal ? await deps.readLocal(chapterKey, page, { signal }) : undefined;
				if (signal.aborted) throw new PageAbortedError(page);
				blob ??= await deps.fetchPage(chapterKey, page, { signal });
				// Zwischenzeitlich verworfen: keine URL erzeugen.
				if (signal.aborted || disposed || entries.get(page) !== entry || !inWindow.has(page)) {
					throw new PageAbortedError(page);
				}
				entry.url = deps.createObjectURL(blob);
				entry.status = 'ready';
				entry.controller = undefined;
				resolveUrl(entry.url);
			} catch (error) {
				const gone = controller.signal.aborted || disposed || entries.get(page) !== entry;
				if (gone) {
					rejectUrl(error instanceof PageAbortedError ? error : new PageAbortedError(page));
				} else {
					entry.status = 'error';
					entry.error = error;
					entry.controller = undefined;
					rejectUrl(error);
				}
			} finally {
				running--;
				if (!disposed) {
					if (entries.get(page) === entry) notify(page);
					pump();
				}
			}
		})();
	}

	function pump(): void {
		while (!disposed && running < concurrency && queue.length > 0) {
			const page = queue.shift() as number;
			const entry = entries.get(page);
			if (!inWindow.has(page)) continue;
			if (entry && entry.status !== 'idle') continue;
			start(page);
		}
	}

	/** Reihenfolge: aktuelle Seiten, dann nach Abstand, vorwärts vor rückwärts. */
	function order(pages: Set<number>): number[] {
		const anchor = current.length > 0 ? Math.min(...current) : 0;
		const distance = (page: number): number =>
			current.includes(page) ? -1 : Math.abs(page - anchor) * 2 + (page < anchor ? 1 : 0);
		return [...pages].sort((a, b) => distance(a) - distance(b) || a - b);
	}

	return {
		setFocus(focus, extra = []) {
			if (disposed) return;
			current = focus.filter((p) => Number.isInteger(p) && p >= 0 && p < pageCount);
			const next = computeWindow(current, extra, radiusFor(current), pageCount);
			// Erst freigeben, dann anfordern: So übersteigt die Zahl lebender URLs das Fenster nie.
			for (const page of [...entries.keys()]) {
				if (!next.has(page)) release(page);
			}
			inWindow = next;
			queue = order(inWindow).filter((page) => {
				const status = entries.get(page)?.status;
				// Fehlgeschlagene Seiten wiederholt erst `request` ausdrücklich.
				return status === undefined || status === 'idle';
			});
			pump();
		},

		request(page) {
			if (disposed) return Promise.reject(new PageAbortedError(page));
			if (!Number.isInteger(page) || page < 0 || page >= pageCount) {
				return Promise.reject(
					new RangeError(`Seite ${page} liegt außerhalb von 0..${pageCount - 1}`)
				);
			}
			if (!inWindow.has(page)) {
				// Außerhalb des Fensters wird nichts geladen; der Aufrufer muss zuerst setFocus rufen.
				return Promise.reject(new PageAbortedError(page));
			}
			const entry = entries.get(page);
			if (entry?.status === 'ready' && entry.url !== undefined) return Promise.resolve(entry.url);
			if (entry?.status === 'loading' && entry.promise) return entry.promise;
			if (entry?.status === 'error') entries.delete(page);
			// Vordrängeln: sofort starten, auch wenn alle Plätze belegt sind.
			start(page);
			return (entries.get(page) as Entry).promise as Promise<string>;
		},

		state(page) {
			const entry = entries.get(page);
			if (!entry) return { status: 'idle' };
			return { status: entry.status, url: entry.url, error: entry.error };
		},

		liveCount() {
			let count = 0;
			for (const entry of entries.values()) if (entry.url !== undefined) count++;
			return count;
		},

		windowSize: () => inWindow.size,
		windowPages: () => [...inWindow].sort((a, b) => a - b),

		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},

		dispose() {
			if (disposed) return;
			disposed = true;
			for (const page of [...entries.keys()]) release(page);
			queue = [];
			inWindow = new Set();
			listeners.clear();
		}
	};
}
