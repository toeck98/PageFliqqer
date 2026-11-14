// Metadaten-Cache für die Offline-Navigation (T-110, FR-106).
//
// Jede geladene Bibliothek, Serie, jeder Band und jedes Kapitel wird in Dexie gespiegelt. Die Oberfläche
// liest immer aus Dexie (liveQuery) und stößt die Synchronisation an: erst lokal anzeigen, dann
// aktualisieren (stale-while-revalidate). Alle Funktionen sind rein im Sinne von NFR-07: Quelle,
// Repositories und Uhr werden eingespeist.

import { isAbortError, isOfflineError } from '#lib/sources/errors.ts';
import {
	chapterToRecord,
	libraryToRecord,
	readingListEntryToRecord,
	readingListToRecord,
	seriesToRecord,
	volumeToRecord
} from '#lib/sources/records.ts';
import type {
	ContentKey,
	ContentSource,
	ReadingListInfo,
	SeriesDetail,
	SeriesInfo
} from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';

export interface SyncDeps {
	source: ContentSource;
	repos: Repos;
	now: () => number;
}

// ---- Bibliotheken ---------------------------------------------------------------------------

export async function syncLibraries(
	{ source, repos, now }: SyncDeps,
	signal?: AbortSignal
): Promise<void> {
	const libraries = await source.libraries({ signal });
	const t = now();
	await repos.libraries.replaceForSource(
		source.id,
		libraries.map((l) => libraryToRecord(l, t))
	);
}

// ---- Serien einer Bibliothek (seitenweise, A-06) --------------------------------------------

export const SERIES_PAGE_SIZE = 100;

export interface SeriesSyncProgress {
	loaded: number;
	total: number;
}

/**
 * Lädt alle Serien einer Bibliothek seitenweise und schreibt jede Seite sofort in den Spiegel, damit die
 * Liste beim Laden wächst. Nach vollständigem Durchlauf werden Serien entfernt, die die Quelle nicht
 * mehr liefert. Bricht der Durchlauf ab (offline, Abbruch), bleibt der alte Stand unverändert erhalten.
 */
export async function syncLibrarySeries(
	{ source, repos, now }: SyncDeps,
	libraryKey: ContentKey,
	options: {
		signal?: AbortSignal;
		pageSize?: number;
		onProgress?: (p: SeriesSyncProgress) => void;
	} = {}
): Promise<void> {
	const pageSize = options.pageSize ?? SERIES_PAGE_SIZE;
	const seen = new Set<ContentKey>();
	let pageNumber = 1;
	let totalPages = 1;
	while (pageNumber <= totalPages) {
		const page = await source.series({ libraryKey, pageNumber, pageSize, signal: options.signal });
		const t = now();
		await repos.series.putMany(page.items.map((s) => seriesToRecord(s, t)));
		for (const s of page.items) seen.add(s.key);
		options.onProgress?.({ loaded: seen.size, total: page.totalItems });
		totalPages = page.totalPages;
		pageNumber++;
		if (page.items.length === 0) break;
	}
	// Vollständig durchlaufen: Serien aufräumen, die es in der Quelle nicht mehr gibt.
	const local = await repos.series.byLibrary(libraryKey);
	const stale = local.filter((s) => !seen.has(s.id));
	for (const s of stale) await repos.series.remove(s.id);
}

/** Schreibt eine Seite von Serien (z. B. "Weiterlesen", "Zuletzt hinzugefügt") in den Spiegel. */
export async function mirrorSeries(
	{ repos, now }: Pick<SyncDeps, 'repos' | 'now'>,
	items: SeriesInfo[]
): Promise<void> {
	const t = now();
	await repos.series.putMany(items.map((s) => seriesToRecord(s, t)));
}

// ---- Serie mit Bänden und Kapiteln (A-09, A-10) ---------------------------------------------

export async function syncSeriesDetail(
	{ source, repos, now }: SyncDeps,
	seriesKey: ContentKey,
	signal?: AbortSignal
): Promise<SeriesDetail> {
	const detail = await source.seriesDetail(seriesKey, { signal });
	const t = now();
	const chapters = [...detail.volumes.flatMap((v) => v.chapters), ...detail.looseChapters];
	await repos.series.putMany([seriesToRecord(detail.series, t)]);
	await repos.volumes.replaceForSeries(
		seriesKey,
		detail.volumes.map((v) => volumeToRecord(v, t)),
		chapters.map((c) => chapterToRecord(c, t))
	);
	return detail;
}

// ---- Leselisten (A-36 bis A-38) -------------------------------------------------------------

export const READING_LIST_PAGE_SIZE = 50;

/** Lädt alle Leselisten und räumt veraltete ab. Die Einträge folgen mit syncReadingListItems. */
export async function syncReadingLists(
	{ source, repos, now }: SyncDeps,
	signal?: AbortSignal
): Promise<ContentKey[]> {
	const lists: ReadingListInfo[] = [];
	let pageNumber = 1;
	let totalPages = 1;
	while (pageNumber <= totalPages) {
		const page = await source.readingLists({
			pageNumber,
			pageSize: READING_LIST_PAGE_SIZE,
			signal
		});
		lists.push(...page.items);
		totalPages = page.totalPages;
		pageNumber++;
		if (page.items.length === 0) break;
	}
	const t = now();
	await repos.readingLists.putLists(lists.map((l) => readingListToRecord(l, t)));
	await repos.readingLists.prune(source.id, new Set(lists.map((l) => l.key)));
	return lists.map((l) => l.key);
}

export async function syncReadingListItems(
	{ source, repos }: SyncDeps,
	readingListKey: ContentKey,
	signal?: AbortSignal
): Promise<void> {
	const entries = await source.readingListItems(readingListKey, { signal });
	await repos.readingLists.replaceItems(readingListKey, entries.map(readingListEntryToRecord));
}

// ---- Stale-while-revalidate -----------------------------------------------------------------

export type SyncOutcome =
	/** Frische Daten sind in den Spiegel geschrieben. */
	| { status: 'fresh' }
	/** Kein Netz oder Quelle nicht erreichbar: der lokale Stand bleibt maßgeblich. */
	| { status: 'offline' }
	/** Die Quelle lehnte ab oder meldete einen Fehler. */
	| { status: 'error'; error: unknown }
	/** Abgebrochen (Seite verlassen). */
	| { status: 'aborted' };

export interface RevalidateHooks {
	/** Soll überhaupt ein Netzzugriff versucht werden? (navigator.onLine) */
	canFetch: () => boolean;
	/** Meldet das Ergebnis einer Anfrage an den Online-Zustand. */
	report: (ok: boolean) => void;
}

/**
 * Führt eine Synchronisation aus und ordnet den Ausgang ein. Wirft nie: Fehler werden zum Ergebnis, damit
 * die Oberfläche den lokalen Stand weiter zeigt. Das Ergebnis eines unnötigen Versuchs ohne Netz ist 'offline'.
 */
export async function revalidate(
	task: () => Promise<unknown>,
	hooks: RevalidateHooks
): Promise<SyncOutcome> {
	if (!hooks.canFetch()) return { status: 'offline' };
	try {
		await task();
		hooks.report(true);
		return { status: 'fresh' };
	} catch (error) {
		if (isAbortError(error)) return { status: 'aborted' };
		if (isOfflineError(error)) {
			hooks.report(false);
			return { status: 'offline' };
		}
		return { status: 'error', error };
	}
}
