// Suche (T-109, FR-105): online über die Quelle, offline in den lokal bekannten Serien (Spiegel).
// Reine Funktion mit eingespeisten Abhängigkeiten.

import { isAbortError, isOfflineError } from '#lib/sources/errors.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { ContentFormat, ContentSource } from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';

export interface SearchItem {
	seriesKey: ContentKey;
	name: string;
	format: ContentFormat;
	/** Name der Bibliothek, wenn bekannt. */
	libraryName?: string;
}

export interface SearchResults {
	/** 'remote': Antwort der Quelle; 'local': aus dem lokalen Spiegel (offline oder Quelle nicht erreichbar). */
	origin: 'remote' | 'local';
	items: SearchItem[];
}

export interface SearchDeps {
	source: ContentSource | undefined;
	repos: Repos;
	/** Soll die Quelle gefragt werden? (navigator.onLine) */
	canFetch: boolean;
	/** Meldet das Ergebnis einer Anfrage an den Online-Zustand. */
	report?: (ok: boolean) => void;
}

/** Entprellzeit der Eingabe in ms (FR-105: Ergebnisse erscheinen während der Eingabe, ohne jede Taste zu senden). */
export const SEARCH_DEBOUNCE_MS = 300;

/** Kürzeste Suchanfrage, die gesendet wird. */
export const MIN_QUERY_LENGTH = 2;

export function normalizeQuery(raw: string): string {
	return raw.trim().replace(/\s+/g, ' ');
}

export async function searchSeries(
	{ source, repos, canFetch, report }: SearchDeps,
	rawQuery: string,
	signal?: AbortSignal
): Promise<SearchResults> {
	const query = normalizeQuery(rawQuery);
	if (query.length < MIN_QUERY_LENGTH) return { origin: 'local', items: [] };

	if (source && source.capabilities.search && canFetch) {
		try {
			const hits = await source.search(query, { signal });
			report?.(true);
			return {
				origin: 'remote',
				items: hits.map((h) => ({
					seriesKey: h.seriesKey,
					name: h.name,
					format: h.format,
					libraryName: h.libraryName || undefined
				}))
			};
		} catch (error) {
			if (isAbortError(error)) throw error;
			// Offline oder Serverfehler: mit dem lokalen Stand weiterarbeiten (Offline hat Vorrang).
			if (isOfflineError(error)) report?.(false);
		}
	}

	const [local, libraries] = await Promise.all([
		repos.series.searchByName(query),
		repos.libraries.list()
	]);
	const names = new Map(libraries.map((l) => [l.id, l.name]));
	return {
		origin: 'local',
		items: local.map((s) => ({
			seriesKey: s.id,
			name: s.name,
			format: s.format,
			libraryName: names.get(s.libraryId)
		}))
	};
}
