// Cover-Lader (T-107): Jedes Cover wird höchstens einmal geladen und danach lokal bedient.
//
//  - Treffer im lokalen Speicher: kein Netzzugriff.
//  - Gleichzeitige Anfragen nach demselben Cover teilen sich einen Abruf.
//  - Höchstens `concurrency` Abrufe gleichzeitig (ein Raster fordert viele Cover auf einmal an).
//  - Kein Netz: Ergebnis undefined, nichts wird gemerkt; ein späterer Versuch lädt nach.
//  - Fehlt das Cover in der Quelle (404), wird das für die Sitzung gemerkt.
//
// Die Abhängigkeiten werden eingespeist (NFR-07).

import { NotFoundError, isAbortError } from '#lib/sources/errors.ts';
import type { CoverRef } from '#lib/sources/types.ts';
import { coverFileName, type CoverStore } from './store.ts';

export interface CoverLoaderDeps {
	store: CoverStore;
	/** Holt das Cover aus der Quelle. */
	fetchCover: (ref: CoverRef, signal?: AbortSignal) => Promise<Blob>;
	/** Gleichzeitige Abrufe (Standard 4). */
	concurrency?: number;
	/** Blobs, die im Speicher bleiben (Standard 200, älteste fliegen zuerst raus). */
	memoryLimit?: number;
}

export class CoverLoader {
	readonly #deps: CoverLoaderDeps;
	readonly #concurrency: number;
	readonly #memoryLimit: number;
	readonly #memory = new Map<string, Blob>();
	readonly #inflight = new Map<string, Promise<Blob | undefined>>();
	readonly #missing = new Set<string>();
	#active = 0;
	readonly #queue: (() => void)[] = [];

	/** Zahl der Abrufe bei der Quelle seit Start (für Tests und Diagnose). */
	fetches = 0;

	constructor(deps: CoverLoaderDeps) {
		this.#deps = deps;
		this.#concurrency = deps.concurrency ?? 4;
		this.#memoryLimit = deps.memoryLimit ?? 200;
	}

	/** Das Cover als Blob oder undefined, wenn es (noch) nicht verfügbar ist. */
	load(ref: CoverRef, signal?: AbortSignal): Promise<Blob | undefined> {
		const name = coverFileName(ref);
		const remembered = this.#memory.get(name);
		if (remembered) return Promise.resolve(remembered);
		if (this.#missing.has(name)) return Promise.resolve(undefined);
		let pending = this.#inflight.get(name);
		if (!pending) {
			pending = this.#resolve(name, ref, signal).finally(() => this.#inflight.delete(name));
			this.#inflight.set(name, pending);
		}
		return pending;
	}

	async #resolve(name: string, ref: CoverRef, signal?: AbortSignal): Promise<Blob | undefined> {
		try {
			const stored = await this.#deps.store.get(name);
			if (stored) return this.#remember(name, stored);
		} catch {
			// Speicher unlesbar: wie ein Fehltreffer behandeln und aus dem Netz laden.
		}
		return this.#withSlot(async () => {
			try {
				this.fetches++;
				const blob = await this.#deps.fetchCover(ref, signal);
				// Ein Fehler beim Speichern darf die Anzeige nicht verhindern.
				await this.#deps.store.put(name, blob).catch(() => undefined);
				return this.#remember(name, blob);
			} catch (error) {
				if (error instanceof NotFoundError) this.#missing.add(name);
				else if (isAbortError(error)) throw error;
				return undefined; // offline, Serverfehler, nicht erlaubt: kein Cover, später erneut versuchen
			}
		});
	}

	#remember(name: string, blob: Blob): Blob {
		this.#memory.delete(name);
		this.#memory.set(name, blob);
		if (this.#memory.size > this.#memoryLimit) {
			const oldest = this.#memory.keys().next().value;
			if (oldest !== undefined) this.#memory.delete(oldest);
		}
		return blob;
	}

	async #withSlot<T>(task: () => Promise<T>): Promise<T> {
		// while statt if: Ein neu hinzugekommener Aufruf könnte den freien Platz vor dem Wartenden belegen.
		while (this.#active >= this.#concurrency)
			await new Promise<void>((resolve) => this.#queue.push(resolve));
		this.#active++;
		try {
			return await task();
		} finally {
			this.#active--;
			this.#queue.shift()?.();
		}
	}
}
