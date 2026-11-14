// Register der Quellen (D-20, T-113): Aus einem Schlüssel findet man die Quelle, die ihn vergeben hat.
// Bibliothek, Reader und Downloads beziehen Inhalte nur über `registry.forKey(key)` und die Schnittstelle.

import type { SourceRecord } from '../storage/schema.ts';
import { createKavitaSource } from './kavita.ts';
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
		case 'opds':
			throw new Error('OPDS-Quellen folgen in T-901');
	}
}

/** Gemeinsames Register der App. */
export const registry = new SourceRegistry();
