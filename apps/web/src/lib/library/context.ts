// Zugang der Oberfläche zur Quelle und zum Spiegel. Seiten holen Inhalte nur hierüber (NFR-13, D-20).

import { sourceOf, type ContentKey } from '#lib/sources/keys.ts';
import { registry } from '#lib/sources/registry.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import { getRepos } from '#lib/storage/repos/index.ts';
import type { SyncDeps } from './cache.ts';

/**
 * Die Quelle der Bibliothek: Kavita über die native Anbindung. OPDS-Quellen (D-21) haben keine feste Gliederung
 * in Bibliothek, Serie und Band und erscheinen im Katalog (/catalog/[source]), nicht hier. Undefined, solange
 * keine Einrichtung vorliegt.
 */
export function activeSource(): ContentSource | undefined {
	return registry.list().find((source) => source.kind !== 'opds') ?? registry.first();
}

/**
 * Die Quelle, die diesen Schlüssel vergeben hat (Reader, Downloads). Schlüssel ohne erkennbare Quelle
 * (Altbestand, Tests) gehören der Bibliotheksquelle; eine nicht eingerichtete OPDS-Quelle ergibt undefined.
 */
export function sourceForKey(key: ContentKey): ContentSource | undefined {
	let id: string;
	try {
		id = sourceOf(key);
	} catch {
		return activeSource();
	}
	return registry.has(id) ? registry.get(id) : undefined;
}

/** Abhängigkeiten für die Synchronisation; undefined ohne Quelle. */
export function syncDeps(): SyncDeps | undefined {
	const source = activeSource();
	return source ? { source, repos: getRepos(), now: () => Date.now() } : undefined;
}
