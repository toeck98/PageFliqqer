// Sammlungen und Merkliste (T-606, FR-107): Kavita-Sammlungen und "Want to read" anzeigen.
//
// Die Ansichten lesen wie alles andere aus dem lokalen Spiegel und aktualisieren ihn online
// (stale-while-revalidate, T-110). Serien selbst liegen in der Tabelle series; die Listen der Sammlungen
// und die Reihenfolge ihrer Serien stehen in der Tabelle settings, damit sie offline sichtbar bleiben,
// ohne dass das Datenmodell wächst.

import type { ContentKey } from '#lib/sources/keys.ts';
import type { CollectionInfo, ResultPage, SeriesInfo } from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { SeriesRecord } from '#lib/storage/schema.ts';
import { mirrorSeries, type SyncDeps } from './cache.ts';

export const COLLECTIONS_KEY = 'collections.list';
export const WANT_TO_READ_KEY = 'collections.wantToRead';
export const collectionSeriesKey = (collection: ContentKey): string =>
	`collections.series.${collection}`;
export const COLLECTION_PAGE_SIZE = 100;

export interface StoredCollections {
	items: CollectionInfo[];
	fetchedAt: number;
}

export interface StoredKeys {
	keys: ContentKey[];
	fetchedAt: number;
}

const isCollection = (v: unknown): v is CollectionInfo => {
	if (typeof v !== 'object' || v === null) return false;
	const c = v as Record<string, unknown>;
	return (
		typeof c.key === 'string' &&
		typeof c.title === 'string' &&
		typeof c.itemCount === 'number' &&
		typeof c.summary === 'string' &&
		typeof c.promoted === 'boolean'
	);
};

function parseCollections(raw: unknown): StoredCollections | undefined {
	if (typeof raw !== 'object' || raw === null) return undefined;
	const r = raw as Record<string, unknown>;
	if (!Array.isArray(r.items) || typeof r.fetchedAt !== 'number') return undefined;
	return { items: r.items.filter(isCollection), fetchedAt: r.fetchedAt };
}

function parseKeys(raw: unknown): StoredKeys | undefined {
	if (typeof raw !== 'object' || raw === null) return undefined;
	const r = raw as Record<string, unknown>;
	if (!Array.isArray(r.keys) || typeof r.fetchedAt !== 'number') return undefined;
	return {
		keys: r.keys.filter((k): k is string => typeof k === 'string'),
		fetchedAt: r.fetchedAt
	};
}

/** Kann die Quelle Sammlungen und Merkliste anzeigen? */
export function supportsCollections(
	deps: Pick<SyncDeps, 'source'> | undefined
): deps is Pick<SyncDeps, 'source'> {
	const source = deps?.source;
	return !!source?.capabilities.collections && !!source.collections;
}

// ---- Aktualisieren -----------------------------------------------------------------------------

/** Alle Seiten einer seitenweisen Liste von Serien holen. */
async function allSeries(
	fetchPage: (pageNumber: number) => Promise<ResultPage<SeriesInfo>>
): Promise<SeriesInfo[]> {
	const out: SeriesInfo[] = [];
	let pageNumber = 1;
	let totalPages = 1;
	while (pageNumber <= totalPages) {
		const page = await fetchPage(pageNumber);
		out.push(...page.items);
		totalPages = page.totalPages;
		pageNumber++;
		if (page.items.length === 0) break;
	}
	return out;
}

/** Lädt die Sammlungen des Nutzers (A-35) in den Spiegel. */
export async function syncCollections(deps: SyncDeps, signal?: AbortSignal): Promise<void> {
	const { source, repos, now } = deps;
	if (!source.collections) return;
	const items = await source.collections({ signal });
	await repos.settings.set(COLLECTIONS_KEY, {
		items,
		fetchedAt: now()
	} satisfies StoredCollections);
}

/** Lädt die Serien einer Sammlung (A-58) und merkt ihre Reihenfolge. */
export async function syncCollectionSeries(
	deps: SyncDeps,
	collectionKey: ContentKey,
	signal?: AbortSignal
): Promise<void> {
	const { source, repos, now } = deps;
	const list = source.collectionSeries?.bind(source);
	if (!list) return;
	const series = await allSeries((pageNumber) =>
		list(collectionKey, { pageNumber, pageSize: COLLECTION_PAGE_SIZE, signal })
	);
	await mirrorSeries(deps, series);
	await repos.settings.set(collectionSeriesKey(collectionKey), {
		keys: series.map((s) => s.key),
		fetchedAt: now()
	} satisfies StoredKeys);
}

/** Lädt die Merkliste (A-59) und merkt ihre Reihenfolge. */
export async function syncWantToRead(deps: SyncDeps, signal?: AbortSignal): Promise<void> {
	const { source, repos, now } = deps;
	const list = source.wantToRead?.bind(source);
	if (!list) return;
	const series = await allSeries((pageNumber) =>
		list({ pageNumber, pageSize: COLLECTION_PAGE_SIZE, signal })
	);
	await mirrorSeries(deps, series);
	await repos.settings.set(WANT_TO_READ_KEY, {
		keys: series.map((s) => s.key),
		fetchedAt: now()
	} satisfies StoredKeys);
}

// ---- Lesen aus dem Spiegel ---------------------------------------------------------------------

type Reader = Pick<Repos, 'settings' | 'series'>;

/** Sammlungen nach Titel sortiert. */
export async function collectionsOverview(
	repos: Pick<Repos, 'settings'>
): Promise<CollectionInfo[]> {
	const stored = parseCollections(await repos.settings.get(COLLECTIONS_KEY));
	return [...(stored?.items ?? [])].sort((a, b) =>
		a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
	);
}

export interface SeriesListView {
	/** false, solange noch nie geladen wurde (anders als "leer"). */
	loaded: boolean;
	series: SeriesRecord[];
}

async function seriesFor(repos: Reader, raw: unknown): Promise<SeriesListView> {
	const stored = parseKeys(raw);
	if (!stored) return { loaded: false, series: [] };
	const records = await repos.series.getMany(stored.keys);
	// Reihenfolge der Quelle beibehalten; Serien, die der Spiegel nicht (mehr) kennt, entfallen.
	return {
		loaded: true,
		series: records.filter((s): s is SeriesRecord => s !== undefined)
	};
}

export async function collectionSeriesView(
	repos: Reader,
	collectionKey: ContentKey
): Promise<SeriesListView> {
	return seriesFor(repos, await repos.settings.get(collectionSeriesKey(collectionKey)));
}

export async function wantToReadView(repos: Reader): Promise<SeriesListView> {
	return seriesFor(repos, await repos.settings.get(WANT_TO_READ_KEY));
}

/** Titel einer Sammlung aus dem Spiegel. */
export async function collectionTitle(
	repos: Pick<Repos, 'settings'>,
	collectionKey: ContentKey
): Promise<string | undefined> {
	return (await collectionsOverview(repos)).find((c) => c.key === collectionKey)?.title;
}
