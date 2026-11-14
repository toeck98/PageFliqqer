// Lesekontext (T-209, FR-110, FR-208): Der Reader kennt beim Öffnen entweder "Serie" oder "Leseliste"
// samt Kennung. Dieses Modul liefert zum aktuellen Kapitel das nächste und das vorherige, die Position
// in der Liste ("Eintrag n von m") und den ersten noch nicht fertig gelesenen Eintrag.
//
// Online fragt es die Quelle (Serien: A-22/A-23, Leselisten: A-39/A-40). Fehlt das Netz oder scheitert
// die Anfrage, ordnet es aus dem lokalen Spiegel (IndexedDB). Ist die Antwort ohne Netz entstanden,
// wird nur zu heruntergeladenen Kapiteln gewechselt; sonst erscheint ein Hinweis (FR-110, FR-208).
//
// Der Kontext wird als URL-Parameter ?list=<Schlüssel der Leseliste> übergeben und bleibt dadurch beim
// Wechsel zwischen Bild-, PDF- und EPUB-Reader erhalten. Ohne den Parameter gilt die Serie des Kapitels.

import { chapterProgress } from '#lib/library/progress.ts';
import { isAbortError, isOfflineError } from '#lib/sources/errors.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { ContentSource, StepDirection } from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type {
	ChapterRecord,
	ProgressRecord,
	ReadingListItemRecord,
	VolumeRecord
} from '#lib/storage/schema.ts';

export type ReadingContext =
	{ kind: 'series'; seriesKey: ContentKey } | { kind: 'list'; readingListKey: ContentKey };

/** Das Kapitel, von dem aus gewechselt wird; Serie und Band kennt der Reader aus describeUnit. */
export interface ChapterRef {
	chapterKey: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
}

export type Neighbor =
	/** Dorthin geht es weiter. */
	| { status: 'found'; chapterKey: ContentKey }
	/** Es gibt kein weiteres Kapitel (Anfang oder Ende der Serie beziehungsweise Liste). */
	| { status: 'none' }
	/** Das Kapitel gibt es, aber ohne Netz ist es nicht lesbar (nicht heruntergeladen). */
	| { status: 'unavailable'; chapterKey: ContentKey }
	/** Ohne Netz und ohne lokale Metadaten lässt sich der Nachbar nicht bestimmen. */
	| { status: 'unknown' };

export interface ListPosition {
	/** Ab 1. */
	index: number;
	total: number;
}

export type ContextRepos = Pick<
	Repos,
	'chapters' | 'volumes' | 'readingLists' | 'downloads' | 'progress'
>;

export interface ContextDeps {
	/** Ohne Quelle (nicht eingerichtet) wird nur lokal geordnet. */
	source: ContentSource | undefined;
	repos: ContextRepos;
	isOnline(): boolean;
}

// ---- Kontext in der Adresse ---------------------------------------------------------------------

export const LIST_PARAM = 'list';

/** Lesezugriff auf Suchparameter (URLSearchParams und SvelteKits schreibgeschützte Variante). */
export type SearchParams = Pick<URLSearchParams, 'get'>;

/** Kontext aus den Suchparametern der Adresse; ohne Parameter die Serie des Kapitels. */
export function contextFromSearch(
	search: SearchParams | string,
	seriesKey: ContentKey
): ReadingContext {
	const params = typeof search === 'string' ? new URLSearchParams(search) : search;
	const list = params.get(LIST_PARAM);
	return list ? { kind: 'list', readingListKey: list } : { kind: 'series', seriesKey };
}

export const AT_PARAM = 'at';

/**
 * Suchparameter (ohne führendes "?"), die den Kontext in einer Adresse festhalten; "" bei Serien, dem
 * Normalfall. `atEnd` öffnet das Kapitel an seinem Ende (Zurückblättern in das vorherige Kapitel).
 */
export function readerParams(context: ReadingContext, options: { atEnd?: boolean } = {}): string {
	const params = new URLSearchParams();
	if (context.kind === 'list') params.set(LIST_PARAM, context.readingListKey);
	if (options.atEnd) params.set(AT_PARAM, 'end');
	return params.toString();
}

// ---- Lokale Reihenfolge -------------------------------------------------------------------------

/**
 * Kapitel einer Serie in Lesereihenfolge aus dem lokalen Spiegel: Bände aufsteigend nach Nummer (Bände
 * ohne Nummer, also Sonder- und Einzelkapitel, zuletzt), darin nach sortOrder, zuletzt nach Kennung.
 * Entspricht der Anzeige der Serienseite.
 */
export function orderSeriesChapters(
	volumes: readonly Pick<VolumeRecord, 'id' | 'number'>[],
	chapters: readonly ChapterRecord[]
): ChapterRecord[] {
	const rank = new Map<string, number>();
	const volumeOrder = [...volumes].sort(
		(a, b) =>
			(a.number ?? Number.POSITIVE_INFINITY) - (b.number ?? Number.POSITIVE_INFINITY) ||
			a.id.localeCompare(b.id, undefined, { numeric: true })
	);
	volumeOrder.forEach((volume, index) => rank.set(volume.id, index));
	return [...chapters].sort(
		(a, b) =>
			(rank.get(a.volumeId) ?? Number.MAX_SAFE_INTEGER) -
				(rank.get(b.volumeId) ?? Number.MAX_SAFE_INTEGER) ||
			(a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
			a.id.localeCompare(b.id, undefined, { numeric: true })
	);
}

function stepIn<T>(list: readonly T[], index: number, direction: StepDirection): T | undefined {
	return list[index + (direction === 'next' ? 1 : -1)];
}

// ---- Erster offener Eintrag ---------------------------------------------------------------------

/**
 * Erster Eintrag der Liste (in Listenreihenfolge), der noch nicht fertig gelesen ist ("Weiterlesen",
 * FR-110). Lokaler Lesestand mit dirty-Markierung geht vor den Serverstand der Liste. Gibt undefined
 * zurück, wenn alle Einträge gelesen sind; die Oberfläche beginnt dann beim ersten.
 */
export function firstUnfinishedEntry(
	items: readonly ReadingListItemRecord[],
	progress: ReadonlyMap<string, Pick<ProgressRecord, 'pageNum' | 'dirty'>>
): ReadingListItemRecord | undefined {
	const ordered = [...items].sort((a, b) => a.order - b.order);
	return ordered.find(
		(item) =>
			chapterProgress(item.pagesTotal, item.pagesRead ?? 0, progress.get(item.chapterId)).state !==
			'read'
	);
}

// ---- Dienst ------------------------------------------------------------------------------------

export interface ReadingContextService {
	/** Nächstes oder vorheriges Kapitel im Kontext. */
	neighbor(
		context: ReadingContext,
		current: ChapterRef,
		direction: StepDirection,
		options?: { signal?: AbortSignal }
	): Promise<Neighbor>;
	/** "Eintrag n von m"; null außerhalb von Leselisten oder wenn das Kapitel nicht in der Liste steht. */
	position(context: ReadingContext, chapterKey: ContentKey): Promise<ListPosition | null>;
	/** Erster nicht fertig gelesener Eintrag einer Leseliste (aus dem lokalen Spiegel). */
	firstUnfinished(readingListKey: ContentKey): Promise<ReadingListItemRecord | undefined>;
}

export function createReadingContextService(deps: ContextDeps): ReadingContextService {
	const { repos } = deps;

	async function localNeighbor(
		context: ReadingContext,
		current: ChapterRef,
		direction: StepDirection
	): Promise<ContentKey | null | undefined> {
		if (context.kind === 'list') {
			const items = await repos.readingLists.items(context.readingListKey);
			const index = items.findIndex((item) => item.chapterId === current.chapterKey);
			if (index < 0) return undefined;
			return stepIn(items, index, direction)?.chapterId ?? null;
		}
		const [volumes, chapters] = await Promise.all([
			repos.volumes.bySeries(context.seriesKey),
			repos.chapters.bySeries(context.seriesKey)
		]);
		const ordered = orderSeriesChapters(volumes, chapters);
		const index = ordered.findIndex((chapter) => chapter.id === current.chapterKey);
		if (index < 0) return undefined;
		return stepIn(ordered, index, direction)?.id ?? null;
	}

	return {
		async neighbor(context, current, direction, options = {}) {
			const { source } = deps;
			let offline = !source || !deps.isOnline();
			if (source && !offline) {
				try {
					const key =
						context.kind === 'series'
							? await source.adjacentChapter({
									direction,
									seriesKey: context.seriesKey,
									volumeKey: current.volumeKey,
									chapterKey: current.chapterKey,
									signal: options.signal
								})
							: await source.adjacentReadingListChapter({
									direction,
									readingListKey: context.readingListKey,
									chapterKey: current.chapterKey,
									signal: options.signal
								});
					return key ? { status: 'found', chapterKey: key } : { status: 'none' };
				} catch (error) {
					if (isAbortError(error)) throw error;
					// Kein Netz: nur Heruntergeladenes. Anderer Fehler der Quelle: lokal ordnen, ohne Einschränkung.
					offline = isOfflineError(error);
				}
			}

			const key = await localNeighbor(context, current, direction);
			if (key === undefined) return { status: 'unknown' };
			if (key === null) return { status: 'none' };
			if (offline && !(await repos.downloads.isComplete(key))) {
				return { status: 'unavailable', chapterKey: key };
			}
			return { status: 'found', chapterKey: key };
		},

		async position(context, chapterKey) {
			if (context.kind !== 'list') return null;
			let keys = (await repos.readingLists.items(context.readingListKey)).map((i) => i.chapterId);
			if (keys.length === 0 && deps.source && deps.isOnline()) {
				try {
					const entries = await deps.source.readingListItems(context.readingListKey);
					keys = entries.map((entry) => entry.chapterKey);
				} catch (error) {
					if (isAbortError(error)) throw error;
				}
			}
			const index = keys.indexOf(chapterKey);
			return index < 0 ? null : { index: index + 1, total: keys.length };
		},

		async firstUnfinished(readingListKey) {
			const items = await repos.readingLists.items(readingListKey);
			const records = await repos.progress.getMany(items.map((item) => item.chapterId));
			const progress = new Map<string, ProgressRecord>();
			for (const record of records) if (record) progress.set(record.chapterId, record);
			return firstUnfinishedEntry(items, progress);
		}
	};
}
