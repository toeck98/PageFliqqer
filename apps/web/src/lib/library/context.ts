// Zugang der Oberfläche zur Quelle und zum Spiegel. Seiten holen Inhalte nur hierüber (NFR-13, D-20).

import { registry } from '#lib/sources/registry.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import { getRepos } from '#lib/storage/repos/index.ts';
import type { SyncDeps } from './cache.ts';

/** Die aktive Quelle (bisher genau eine). Undefined, solange keine Einrichtung vorliegt. */
export function activeSource(): ContentSource | undefined {
	return registry.first();
}

/** Abhängigkeiten für die Synchronisation; undefined ohne Quelle. */
export function syncDeps(): SyncDeps | undefined {
	const source = activeSource();
	return source ? { source, repos: getRepos(), now: () => Date.now() } : undefined;
}
