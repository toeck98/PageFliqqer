// Register der Quellen (D-20, T-113): Aus einem Schlüssel findet man die Quelle, die ihn vergeben hat.
// Bibliothek, Reader und Downloads beziehen Inhalte nur über `registry.forKey(key)` und die Schnittstelle.

import type { SourceRecord } from '../storage/schema.ts';
import { createKavitaSource } from './kavita.ts';
import { authHeadersFor, createOpdsSource, flavorOfRecord, type OpdsStore } from './opds.ts';
import { isValidSourceId, sourceOf, type ContentKey } from './keys.ts';
import type { ContentSource } from './types.ts';

export class SourceRegistry {
	readonly #sources = new Map<string, ContentSource>();

	register(source: ContentSource): void {
		if (!isValidSourceId(source.id)) throw new Error(`Ungültige Quellenkennung: "${source.id}"`);
		if (this.#sources.has(source.id))
			throw new Error(`Quelle "${source.id}" ist schon registriert`);
		this.#sources.set(source.id, source);
	}

	unregister(sourceId: string): void {
		this.#sources.delete(sourceId);
	}

	has(sourceId: string): boolean {
		return this.#sources.has(sourceId);
	}

	/** Die Quelle mit dieser Kennung; wirft, wenn sie fehlt. */
	get(sourceId: string): ContentSource {
		const source = this.#sources.get(sourceId);
		if (!source) throw new Error(`Unbekannte Quelle: "${sourceId}"`);
		return source;
	}

	/** Die Quelle, die diesen Schlüssel vergeben hat. */
	forKey(key: ContentKey): ContentSource {
		return this.get(sourceOf(key));
	}

	list(): ContentSource[] {
		return [...this.#sources.values()];
	}

	/** Die erste (und bisher einzige) Quelle; für Oberflächen, die noch keine Quellenauswahl haben. */
	first(): ContentSource | undefined {
		return this.#sources.values().next().value;
	}

	clear(): void {
		this.#sources.clear();
	}
}

export interface SourceFactoryDeps {
	/** Liefert den Auth Key (aus IndexedDB, nie aus der URL). */
	getAuthKey: () => string | undefined | Promise<string | undefined>;
	fetch?: typeof fetch;
	/** Gleiche Origin als Standard; in Tests und E2E eine feste Basisadresse. */
	baseUrl?: string;
	onUnauthorized?: () => void;
	/** Nur für OPDS-Quellen (D-21). */
	opds?: {
		store: OpdsStore;
		/** Herkunft der App; absolute Adressen dorthin gelten als eigene. */
		ownOrigin?: string;
		/** Breite für {maxWidth}; undefined: volle Größe. */
		maxWidth?: () => number | undefined;
		now?: () => number;
	};
}

/** Baut die Quelle zu einem gespeicherten Quellen-Datensatz. */
export function createSourceFromRecord(
	record: SourceRecord,
	deps: SourceFactoryDeps
): ContentSource {
	switch (record.kind) {
		case 'kavita':
			return createKavitaSource({
				id: record.id,
				name: record.name,
				baseUrl: deps.baseUrl,
				getAuthKey: deps.getAuthKey,
				fetch: deps.fetch,
				onUnauthorized: deps.onUnauthorized
			});
		case 'opds': {
			const opds = deps.opds;
			if (!opds) throw new Error('OPDS-Quellen brauchen deps.opds');
			return createOpdsSource({
				id: record.id,
				name: record.name,
				flavor: flavorOfRecord(record),
				proxyPrefix: record.proxyPrefix,
				authHeaders: authHeadersFor(record, deps.getAuthKey),
				store: opds.store,
				fetch: deps.fetch,
				ownOrigin: opds.ownOrigin,
				now: opds.now,
				maxWidth: opds.maxWidth,
				search: record.capabilities.search,
				// Kavitas OPDS-Quelle meldet den Stand über die native Quelle (opds-progress.ts).
				nativeSource: () => (registry.has('kavita') ? registry.get('kavita') : undefined),
				onUnauthorized: deps.onUnauthorized
			});
		}
	}
}

/** Gemeinsames Register der App. */
export const registry = new SourceRegistry();
