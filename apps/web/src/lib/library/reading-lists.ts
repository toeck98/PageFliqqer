// Leselisten anzeigen (T-114, FR-109, Flow F-07 Schritt 1).
// Listen und Einträge werden in readingLists und readingListItems gespiegelt, damit sie offline
// aufrufbar sind. Die Fähigkeit readingLists der Quelle entscheidet, ob der Bereich etwas anbietet.

import { isAbortError, isOfflineError } from '#lib/sources/errors.ts';
import { syncReadingListItems, syncReadingLists, type SyncDeps } from './cache.ts';

/**
 * Lädt alle Leselisten und danach die Einträge jeder Liste, eine nach der anderen. So sind auch Listen
 * offline aufrufbar, die der Nutzer noch nicht geöffnet hat. Scheitert die Einträge einer Liste, laufen
 * die übrigen weiter; der erste Fehler wird am Ende geworfen (Abbruch und Offline sofort).
 */
export async function syncAllReadingLists(
	deps: SyncDeps,
	signal?: AbortSignal,
	onProgress?: (done: number, total: number) => void
): Promise<void> {
	if (!deps.source.capabilities.readingLists) return;
	const keys = await syncReadingLists(deps, signal);
	let firstError: unknown;
	let done = 0;
	for (const key of keys) {
		try {
			await syncReadingListItems(deps, key, signal);
		} catch (error) {
			// Netz weg oder abgebrochen: sofort aufhören, der Rest wäre ebenso vergeblich.
			if (isAbortError(error) || isOfflineError(error)) throw error;
			firstError ??= error;
		}
		onProgress?.(++done, keys.length);
	}
	if (firstError !== undefined) throw firstError;
}

/** Unterstützt die Quelle Leselisten? (Die Navigation bleibt, die Seite erklärt sonst, warum sie leer ist.) */
export function supportsReadingLists(deps: Pick<SyncDeps, 'source'> | undefined): boolean {
	return deps?.source.capabilities.readingLists ?? false;
}
