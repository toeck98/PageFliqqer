// Vorschaubilder für den Seitenregler (T-603, FR-604).
//
// Online kommt das Vorschaubild von der Quelle (A-18, klein und schnell). Ohne Netz, oder wenn die Quelle
// keines liefert, wird es aus der lokal gespeicherten Seite erzeugt: createImageBitmap mit Zielgröße
// (dekodiert schon verkleinert) und Canvas für die Ausgabe. Ergebnisse stehen in einem kleinen
// Zwischenspeicher (LRU); verdrängte Objekt-URLs werden widerrufen.
//
// Alle Abhängigkeiten werden eingespeist, die Logik läuft in Tests ohne Browser.

import type { ContentKey } from '#lib/sources/keys.ts';

export const THUMB_MAX_SIDE = 160;
export const THUMB_CACHE_SIZE = 40;

export interface ThumbnailDeps {
	/** Netzzustand der App. */
	isOnline(): boolean;
	/** Vorschaubild der Quelle (A-18); fehlt, wenn die Quelle keines anbietet. */
	fetchRemote?: (chapterKey: ContentKey, page: number, signal: AbortSignal) => Promise<Blob>;
	/** Gespeicherte Seite (volle Größe) oder null, wenn sie nicht lokal liegt. */
	readLocal(chapterKey: ContentKey, page: number, signal: AbortSignal): Promise<Blob | null>;
	/** Verkleinert ein Bild auf höchstens `maxSide` Pixel Kantenlänge. */
	shrink(blob: Blob, maxSide: number): Promise<Blob>;
	createObjectURL(blob: Blob): string;
	revokeObjectURL(url: string): void;
}

export type ThumbnailSource = 'remote' | 'local';

export interface Thumbnail {
	url: string;
	source: ThumbnailSource;
}

export interface ThumbnailLoader {
	/** Vorschaubild einer Seite (nullbasiert); null, wenn es keines gibt. Bricht bei `signal` ab. */
	get(page: number, signal?: AbortSignal): Promise<Thumbnail | null>;
	/** Widerruft alle URLs. */
	dispose(): void;
}

export function createThumbnailLoader(
	deps: ThumbnailDeps,
	options: { chapterKey: ContentKey; cacheSize?: number; maxSide?: number }
): ThumbnailLoader {
	const { chapterKey } = options;
	const limit = options.cacheSize ?? THUMB_CACHE_SIZE;
	const maxSide = options.maxSide ?? THUMB_MAX_SIDE;
	/** Einfügereihenfolge = Alter; Map hält sie. Zugriff schiebt nach hinten. */
	const cache = new Map<number, Thumbnail>();
	const pending = new Map<number, Promise<Thumbnail | null>>();
	let disposed = false;

	function remember(page: number, thumb: Thumbnail): void {
		cache.set(page, thumb);
		while (cache.size > limit) {
			const oldest = cache.keys().next().value as number;
			const evicted = cache.get(oldest);
			cache.delete(oldest);
			if (evicted) deps.revokeObjectURL(evicted.url);
		}
	}

	async function load(page: number, signal: AbortSignal): Promise<Thumbnail | null> {
		if (deps.isOnline() && deps.fetchRemote) {
			try {
				const blob = await deps.fetchRemote(chapterKey, page, signal);
				if (signal.aborted) return null;
				return { url: deps.createObjectURL(blob), source: 'remote' };
			} catch {
				if (signal.aborted) return null;
				// Quelle liefert nichts: aus der lokalen Seite ableiten, falls vorhanden.
			}
		}
		try {
			const full = await deps.readLocal(chapterKey, page, signal);
			if (!full || signal.aborted) return null;
			const small = await deps.shrink(full, maxSide);
			if (signal.aborted) return null;
			return { url: deps.createObjectURL(small), source: 'local' };
		} catch {
			return null;
		}
	}

	return {
		async get(page, signal) {
			if (disposed) return null;
			const hit = cache.get(page);
			if (hit) {
				cache.delete(page);
				cache.set(page, hit);
				return hit;
			}
			let job = pending.get(page);
			if (!job) {
				// Gemeinsame Anfrage je Seite; ein einzelner Aufrufer, der abbricht, stoppt sie nicht für andere.
				const controller = new AbortController();
				job = load(page, controller.signal).then((thumb) => {
					pending.delete(page);
					if (!thumb) return null;
					if (disposed) {
						deps.revokeObjectURL(thumb.url);
						return null;
					}
					remember(page, thumb);
					return thumb;
				});
			}
			pending.set(page, job);
			if (!signal) return job;
			if (signal.aborted) return null;
			return Promise.race([
				job,
				new Promise<null>((resolve) =>
					signal.addEventListener('abort', () => resolve(null), { once: true })
				)
			]);
		},
		dispose() {
			disposed = true;
			for (const thumb of cache.values()) deps.revokeObjectURL(thumb.url);
			cache.clear();
		}
	};
}

// ---- Verkleinern im Browser -----------------------------------------------------------------------

/** Zielgröße, die das Seitenverhältnis hält und die längere Kante auf `maxSide` begrenzt. */
export function targetSize(
	width: number,
	height: number,
	maxSide: number
): { width: number; height: number } {
	if (width <= 0 || height <= 0) return { width: maxSide, height: maxSide };
	const scale = Math.min(1, maxSide / Math.max(width, height));
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale))
	};
}

/**
 * Verkleinert ein Bild im Browser: createImageBitmap liest die Maße, dann dekodiert es mit Zielgröße
 * (spart Speicher bei großen Seiten), ein Canvas schreibt JPEG.
 */
export async function shrinkInBrowser(blob: Blob, maxSide: number): Promise<Blob> {
	const probe = await createImageBitmap(blob);
	const { width, height } = targetSize(probe.width, probe.height, maxSide);
	probe.close();
	const bitmap = await createImageBitmap(blob, {
		resizeWidth: width,
		resizeHeight: height,
		resizeQuality: 'medium'
	});
	try {
		const canvas =
			typeof OffscreenCanvas !== 'undefined'
				? new OffscreenCanvas(width, height)
				: Object.assign(document.createElement('canvas'), { width, height });
		const context = canvas.getContext('2d') as
			CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
		if (!context) throw new Error('Canvas nicht verfügbar');
		context.drawImage(bitmap, 0, 0, width, height);
		if (canvas instanceof HTMLCanvasElement) {
			return await new Promise<Blob>((resolve, reject) =>
				canvas.toBlob(
					(result) => (result ? resolve(result) : reject(new Error('toBlob ohne Ergebnis'))),
					'image/jpeg',
					0.7
				)
			);
		}
		return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
	} finally {
		bitmap.close();
	}
}
