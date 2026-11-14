// Lesende Abfragen auf den Spiegel (Dexie) für die Oberfläche (T-107, T-108, T-110, T-114).
// Sie sind als Funktionen von `repos` geschrieben, damit sie in liveState/liveQuery laufen und ohne
// Browser testbar sind. Nichts hier greift auf das Netz zu.

import type { ContentKey } from '#lib/sources/keys.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type {
	ChapterRecord,
	DownloadRecord,
	LibraryRecord,
	ProgressRecord,
	ReadingListItemRecord,
	ReadingListRecord,
	SeriesRecord,
	VolumeRecord
} from '#lib/storage/schema.ts';
import { chapterProgress, sumProgress, type ChapterProgress } from './progress.ts';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Sortierung nach Sortiername der Quelle, sonst nach Name; Zahlen natürlich ("Band 2" vor "Band 10"). */
export function compareSeries(a: SeriesRecord, b: SeriesRecord): number {
	return collator.compare(a.sortName ?? a.name, b.sortName ?? b.name);
}

// ---- Downloads ------------------------------------------------------------------------------

/** Serien, von denen mindestens ein Kapitel vollständig heruntergeladen ist. */
export async function downloadedSeriesIds(repos: Repos): Promise<Set<ContentKey>> {
	const complete = await repos.downloads.complete();
	return new Set(complete.map((d) => d.seriesId));
}

// ---- Bibliotheken und ihre Serien -----------------------------------------------------------

export interface LibraryView extends LibraryRecord {
	/** Serien dieser Bibliothek im Spiegel. */
	seriesCount: number;
	/** Serien mit mindestens einem vollständig heruntergeladenen Kapitel. */
	downloadedSeriesCount: number;
}

export async function librariesView(repos: Repos): Promise<LibraryView[]> {
	const [libraries, downloaded] = await Promise.all([
		repos.libraries.list(),
		downloadedSeriesIds(repos)
	]);
	return Promise.all(
		libraries.map(async (library) => {
			const series = await repos.series.byLibrary(library.id);
			return {
				...library,
				seriesCount: series.length,
				downloadedSeriesCount: series.filter((s) => downloaded.has(s.id)).length
			};
		})
	);
}

export async function seriesForLibrary(
	repos: Repos,
	libraryKey: ContentKey,
	options: { downloadedOnly: boolean }
): Promise<SeriesRecord[]> {
	const all = await repos.series.byLibrary(libraryKey);
	if (!options.downloadedOnly) return all.sort(compareSeries);
	const downloaded = await downloadedSeriesIds(repos);
	return all.filter((s) => downloaded.has(s.id)).sort(compareSeries);
}

// ---- Serie mit Bänden und Kapiteln ----------------------------------------------------------

export interface ChapterView extends ChapterRecord {
	progress: ChapterProgress;
	download: DownloadRecord | undefined;
}

export interface VolumeView extends VolumeRecord {
	chapters: ChapterView[];
	progress: ChapterProgress;
}

export interface SeriesDetailView {
	series: SeriesRecord;
	volumes: VolumeView[];
	/** Kapitel ohne eigenen Band und Sonderkapitel. */
	looseChapters: ChapterView[];
	progress: ChapterProgress;
}

const bySortOrder = (a: ChapterRecord, b: ChapterRecord) =>
	(a.sortOrder ?? 0) - (b.sortOrder ?? 0) || collator.compare(a.number, b.number);

/**
 * Setzt die Datensätze zur Detailansicht zusammen (reine Funktion). Kapitel, deren Band nicht unter den
 * gespeicherten Bänden ist, gelten als "lose" (Kavita führt sie unter einem verborgenen Sammelband).
 */
export function buildSeriesDetail(input: {
	series: SeriesRecord;
	volumes: VolumeRecord[];
	chapters: ChapterRecord[];
	progress: ReadonlyMap<ContentKey, ProgressRecord>;
	downloads: ReadonlyMap<ContentKey, DownloadRecord>;
}): SeriesDetailView {
	const view = (c: ChapterRecord): ChapterView => ({
		...c,
		progress: chapterProgress(c.pages, c.pagesRead ?? 0, input.progress.get(c.id)),
		download: input.downloads.get(c.id)
	});

	const volumeIds = new Set(input.volumes.map((v) => v.id));
	const byVolume = new Map<ContentKey, ChapterRecord[]>();
	const loose: ChapterRecord[] = [];
	for (const chapter of input.chapters) {
		if (volumeIds.has(chapter.volumeId)) {
			const list = byVolume.get(chapter.volumeId) ?? [];
			list.push(chapter);
			byVolume.set(chapter.volumeId, list);
		} else {
			loose.push(chapter);
		}
	}

	// Bände mit Nummer aufsteigend, danach die ohne Nummer.
	const volumes = [...input.volumes]
		.sort(
			(a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || collator.compare(a.name, b.name)
		)
		.map((v): VolumeView => {
			const chapters = (byVolume.get(v.id) ?? []).sort(bySortOrder).map(view);
			return { ...v, chapters, progress: sumProgress(chapters.map((c) => c.progress)) };
		});
	const looseChapters = loose.sort(bySortOrder).map(view);

	return {
		series: input.series,
		volumes,
		looseChapters,
		progress: sumProgress(
			[...volumes.flatMap((v) => v.chapters), ...looseChapters].map((c) => c.progress)
		)
	};
}

export async function seriesDetailView(
	repos: Repos,
	seriesKey: ContentKey
): Promise<SeriesDetailView | undefined> {
	const series = await repos.series.get(seriesKey);
	if (!series) return undefined;
	const [volumes, chapters, downloads] = await Promise.all([
		repos.volumes.bySeries(seriesKey),
		repos.chapters.bySeries(seriesKey),
		repos.downloads.bySeries(seriesKey)
	]);
	const progress = await repos.progress.getMany(chapters.map((c) => c.id));
	return buildSeriesDetail({
		series,
		volumes,
		chapters,
		progress: new Map(
			progress.filter((p): p is ProgressRecord => p !== undefined).map((p) => [p.chapterId, p])
		),
		downloads: new Map(downloads.map((d) => [d.chapterId, d]))
	});
}

// ---- Startseite (T-108) ---------------------------------------------------------------------

export interface ContinueEntry {
	chapter: ChapterRecord;
	series: SeriesRecord;
	progress: ChapterProgress;
}

/**
 * Zuletzt gelesene, vollständig heruntergeladene Kapitel mit angefangenem Fortschritt, neueste zuerst
 * (Offline-Variante von "Weiterlesen": nur lokale Daten, FR-104).
 */
export async function continueOffline(repos: Repos, limit = 10): Promise<ContinueEntry[]> {
	const complete = new Set((await repos.downloads.complete()).map((d) => d.chapterId));
	if (complete.size === 0) return [];
	const rows = (await repos.db.progress.orderBy('chapterId').toArray())
		.filter((p) => complete.has(p.chapterId))
		.sort((a, b) => b.updatedAtLocal - a.updatedAtLocal);
	const entries: ContinueEntry[] = [];
	for (const row of rows) {
		if (entries.length >= limit) break;
		const [chapter, series] = await Promise.all([
			repos.chapters.get(row.chapterId),
			repos.series.get(row.seriesId)
		]);
		if (!chapter || !series) continue;
		const progress = chapterProgress(chapter.pages, chapter.pagesRead ?? 0, row);
		if (progress.state === 'read') continue;
		entries.push({ chapter, series, progress });
	}
	return entries;
}

/** Serien mit vollständig heruntergeladenen Kapiteln, zuletzt geladene zuerst. */
export async function downloadedSeries(repos: Repos, limit = 50): Promise<SeriesRecord[]> {
	const complete = (await repos.downloads.complete()).sort(
		(a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)
	);
	const ids: ContentKey[] = [];
	for (const d of complete) if (!ids.includes(d.seriesId)) ids.push(d.seriesId);
	const records = await repos.series.getMany(ids.slice(0, limit));
	return records.filter((s): s is SeriesRecord => s !== undefined);
}

/** Schlüssel der zuletzt angezeigten Listen der Startseite (damit sie beim Start sofort erscheint). */
export const HOME_ON_DECK_KEY = 'home.onDeck';
export const HOME_RECENT_KEY = 'home.recentlyAdded';

export async function seriesByKeys(
	repos: Repos,
	keys: readonly ContentKey[]
): Promise<SeriesRecord[]> {
	const records = await repos.series.getMany([...keys]);
	return records.filter((s): s is SeriesRecord => s !== undefined);
}

// ---- Leselisten (T-114) ---------------------------------------------------------------------

export interface ReadingListEntryView extends ReadingListItemRecord {
	progress: ChapterProgress;
	download: DownloadRecord | undefined;
}

export interface ReadingListView {
	list: ReadingListRecord;
	entries: ReadingListEntryView[];
	progress: ChapterProgress;
}

export async function readingListsOverview(repos: Repos): Promise<ReadingListRecord[]> {
	const lists = await repos.readingLists.list();
	return lists.sort((a, b) => collator.compare(a.title, b.title));
}

export async function readingListView(
	repos: Repos,
	listKey: ContentKey
): Promise<ReadingListView | undefined> {
	const list = await repos.readingLists.get(listKey);
	if (!list) return undefined;
	const items = await repos.readingLists.items(listKey);
	const chapterIds = items.map((i) => i.chapterId);
	const [downloads, progress] = await Promise.all([
		repos.downloads.getMany(chapterIds),
		repos.progress.getMany(chapterIds)
	]);
	const entries = items.map((item, index): ReadingListEntryView => ({
		...item,
		progress: chapterProgress(item.pagesTotal, item.pagesRead ?? 0, progress[index]),
		download: downloads[index]
	}));
	return { list, entries, progress: sumProgress(entries.map((e) => e.progress)) };
}
