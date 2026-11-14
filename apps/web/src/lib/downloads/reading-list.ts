// Leselisten herunterladen und offline lesen (T-312, Flow F-07, FR-111, FR-110).
//
//  - "Liste herunterladen" und "ab hier herunterladen": Größenabschätzung (A-42) gegen den freien Speicher,
//    danach alle fehlenden Einträge in Listenreihenfolge mit Herkunft 'list' einreihen.
//  - Welche Listen heruntergeladen sind, steht in settings ("downloads.readingLists").
//  - Sicheres Löschen einer heruntergeladenen Liste: Entfernt werden nur Kapitel, die nicht angepinnt sind,
//    keinen offenen Outbox-Eintrag haben, nicht einzeln (manuell) vorgemerkt sind und nicht auch zu einer
//    anderen heruntergeladenen Liste gehören.
//
// Den Offline-Fall von FR-110 (nächster Eintrag aus readingListItems, nur heruntergeladene) deckt der
// Lesekontext ab (reader/context.ts).

import type { ContentKey } from '#lib/sources/keys.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { ReadingListItemRecord } from '#lib/storage/schema.ts';
import type { EnqueueResult } from './engine.ts';

export const DOWNLOADED_LISTS_KEY = 'downloads.readingLists';

/** Eine als heruntergeladen vorgemerkte Liste. */
export interface DownloadedList {
	/** Zeitpunkt des Vormerkens. */
	since: number;
	/** Ab diesem Kapitel (Einträge davor gehören nicht dazu); null: die ganze Liste. */
	from: ContentKey | null;
}

export type DownloadedLists = Record<ContentKey, DownloadedList>;

export interface ReadingListDeps {
	repos: Pick<Repos, 'readingLists' | 'downloads' | 'outbox' | 'progress' | 'settings'>;
	engine: {
		enqueueMany(keys: readonly ContentKey[], options: { origin: 'list' }): Promise<EnqueueResult>;
		remove(chapterKey: ContentKey): Promise<void>;
	};
	sourceFor(key: ContentKey): ContentSource | undefined;
	isOnline(): boolean;
	/** Freier Platz in Byte (Kontingent minus Belegung) oder null, wenn unbekannt. */
	freeBytes(): Promise<number | null>;
	now(): number;
}

// ---- Reine Hilfen ------------------------------------------------------------------------------

/**
 * Kapitel einer Liste in Listenreihenfolge, ab `from` (einschließlich). Ein Kapitel, das mehrfach in der
 * Liste steht, kommt einmal vor (an der ersten Stelle). Ist `from` nicht in der Liste, ist die Auswahl leer.
 */
export function selectListChapters(
	items: readonly Pick<ReadingListItemRecord, 'order' | 'chapterId'>[],
	from: ContentKey | null = null
): ContentKey[] {
	const ordered = [...items].sort((a, b) => a.order - b.order);
	const start = from === null ? 0 : ordered.findIndex((item) => item.chapterId === from);
	if (start < 0) return [];
	return [...new Set(ordered.slice(start).map((item) => item.chapterId))];
}

/** Rechnet die Schätzung der ganzen Liste auf den Anteil der fehlenden Seiten um. */
export function scaleEstimate(totalBytes: number, allPages: number, missingPages: number): number {
	if (allPages <= 0) return totalBytes;
	return Math.round(totalBytes * Math.min(1, Math.max(0, missingPages / allPages)));
}

/** Passt die Schätzung in den freien Platz? null, wenn eines von beiden unbekannt ist. */
export function fitsInStorage(bytes: number | null, free: number | null): boolean | null {
	if (bytes === null || free === null) return null;
	return bytes <= free;
}

// ---- Heruntergeladene Listen --------------------------------------------------------------------

function parseDownloaded(raw: unknown): DownloadedLists {
	if (typeof raw !== 'object' || raw === null) return {};
	const out: DownloadedLists = {};
	for (const [key, value] of Object.entries(raw)) {
		if (typeof value !== 'object' || value === null) continue;
		const v = value as Record<string, unknown>;
		out[key] = {
			since: typeof v.since === 'number' ? v.since : 0,
			from: typeof v.from === 'string' ? v.from : null
		};
	}
	return out;
}

export async function downloadedLists(repos: Pick<Repos, 'settings'>): Promise<DownloadedLists> {
	return parseDownloaded(await repos.settings.get(DOWNLOADED_LISTS_KEY));
}

async function saveDownloaded(
	repos: Pick<Repos, 'settings'>,
	lists: DownloadedLists
): Promise<void> {
	await repos.settings.set(DOWNLOADED_LISTS_KEY, lists);
}

export async function isListDownloaded(
	repos: Pick<Repos, 'settings'>,
	listKey: ContentKey
): Promise<boolean> {
	return listKey in (await downloadedLists(repos));
}

// ---- Größenabschätzung -------------------------------------------------------------------------

export interface ListEstimate {
	/** Kapitel, die eingereiht würden (noch nicht vollständig heruntergeladen). */
	chapters: number;
	/** Schon vollständig vorhandene Kapitel der Auswahl. */
	alreadyLocal: number;
	/** Geschätzte Größe der fehlenden Kapitel; null, wenn nicht bekannt (offline, Quelle ohne Schätzung). */
	bytes: number | null;
	freeBytes: number | null;
	/** Passt in den freien Platz; null, wenn unbekannt. false: warnen (FR-308). */
	fits: boolean | null;
}

async function missingOf(
	deps: Pick<ReadingListDeps, 'repos'>,
	items: readonly ReadingListItemRecord[],
	from: ContentKey | null
) {
	const keys = selectListChapters(items, from);
	const downloads = await deps.repos.downloads.getMany(keys);
	const missing = keys.filter((_, index) => downloads[index]?.state !== 'complete');
	return { keys, missing };
}

/** Schätzt, was "Liste herunterladen" (oder "ab hier") braucht (A-42), und vergleicht mit dem freien Platz. */
export async function estimateListDownload(
	deps: ReadingListDeps,
	listKey: ContentKey,
	options: { from?: ContentKey | null } = {}
): Promise<ListEstimate> {
	const items = await deps.repos.readingLists.items(listKey);
	const { keys, missing } = await missingOf(deps, items, options.from ?? null);
	const freeBytes = await deps.freeBytes();
	let bytes: number | null = null;
	const source = deps.sourceFor(listKey);
	if (source && deps.isOnline() && missing.length > 0) {
		try {
			const total = await source.estimateSize('readingList', listKey);
			if (total !== null) {
				const pagesOf = (chapterKeys: readonly ContentKey[]) => {
					const wanted = new Set(chapterKeys);
					return items
						.filter((item) => wanted.has(item.chapterId))
						.reduce((sum, item) => sum + item.pagesTotal, 0);
				};
				// A-42 gilt für die ganze Liste; die Auswahl ist ein Teil davon.
				const allPages = pagesOf(items.map((i) => i.chapterId));
				bytes =
					allPages > 0
						? scaleEstimate(total, allPages, pagesOf(missing))
						: scaleEstimate(total, items.length, missing.length);
			}
		} catch {
			bytes = null;
		}
	} else if (missing.length === 0) {
		bytes = 0;
	}
	return {
		chapters: missing.length,
		alreadyLocal: keys.length - missing.length,
		bytes,
		freeBytes,
		fits: fitsInStorage(bytes, freeBytes)
	};
}

// ---- Herunterladen -----------------------------------------------------------------------------

export interface ListDownloadResult {
	queued: ContentKey[];
	alreadyLocal: number;
	failed: { key: ContentKey; error: unknown }[];
}

/**
 * Reiht alle fehlenden Einträge der Liste in Listenreihenfolge ein (Herkunft 'list') und merkt die Liste
 * als heruntergeladen vor. `from` beschränkt auf diesen Eintrag und alle folgenden.
 */
export async function downloadReadingList(
	deps: ReadingListDeps,
	listKey: ContentKey,
	options: { from?: ContentKey | null } = {}
): Promise<ListDownloadResult> {
	const from = options.from ?? null;
	const items = await deps.repos.readingLists.items(listKey);
	const { keys, missing } = await missingOf(deps, items, from);
	const result = await deps.engine.enqueueMany(missing, { origin: 'list' });

	const lists = await downloadedLists(deps.repos);
	const known = lists[listKey];
	// Wer erst "ab hier" und später die ganze Liste lädt, hat dann die ganze Liste; umgekehrt bleibt sie ganz.
	lists[listKey] = {
		since: known?.since ?? deps.now(),
		from: known && (known.from === null || from === null) ? null : from
	};
	await saveDownloaded(deps.repos, lists);
	return {
		queued: result.queued.map((d) => d.chapterId),
		alreadyLocal: keys.length - missing.length,
		failed: result.failed
	};
}

// ---- Löschen -----------------------------------------------------------------------------------

export type KeepReason = 'pinned' | 'outbox' | 'manual' | 'origin' | 'other-list';

export interface ListDeleteResult {
	removed: ContentKey[];
	kept: { key: ContentKey; reason: KeepReason }[];
}

/**
 * Entfernt die Kapitel einer heruntergeladenen Liste, soweit sie nicht anderweitig gebraucht werden, und
 * hebt die Vormerkung der Liste auf. Mit `dryRun` wird nur ermittelt, was geschähe.
 */
export async function deleteReadingListDownload(
	deps: ReadingListDeps,
	listKey: ContentKey,
	options: { dryRun?: boolean } = {}
): Promise<ListDeleteResult> {
	const lists = await downloadedLists(deps.repos);
	const own = lists[listKey];
	const items = await deps.repos.readingLists.items(listKey);
	const keys = selectListChapters(items, own?.from ?? null);

	// Kapitel, die eine andere heruntergeladene Liste braucht.
	const needed = new Set<ContentKey>();
	for (const [otherKey, other] of Object.entries(lists)) {
		if (otherKey === listKey) continue;
		const otherItems = await deps.repos.readingLists.items(otherKey);
		for (const key of selectListChapters(otherItems, other.from)) needed.add(key);
	}

	const result: ListDeleteResult = { removed: [], kept: [] };
	for (const key of keys) {
		const download = await deps.repos.downloads.get(key);
		if (!download) continue;
		const reason = await keepReason(deps, download, needed.has(key));
		if (reason) {
			result.kept.push({ key, reason });
			continue;
		}
		result.removed.push(key);
		if (!options.dryRun) await deps.engine.remove(key);
	}
	if (!options.dryRun && own) {
		delete lists[listKey];
		await saveDownloaded(deps.repos, lists);
	}
	return result;
}

async function keepReason(
	deps: Pick<ReadingListDeps, 'repos'>,
	download: { chapterId: ContentKey; pinned: boolean; origin: string },
	inOtherList: boolean
): Promise<KeepReason | null> {
	if (download.pinned) return 'pinned';
	const [entries, progress] = await Promise.all([
		deps.repos.outbox.byChapter(download.chapterId),
		deps.repos.progress.get(download.chapterId)
	]);
	if (entries.length > 0 || progress?.dirty) return 'outbox';
	if (download.origin === 'manual') return 'manual';
	// Regel und Reise (und alles Künftige) gehören nicht der Liste; nur 'list' und automatisch Vorgeladenes.
	if (download.origin !== 'list' && download.origin !== 'ahead') return 'origin';
	if (inOtherList) return 'other-list';
	return null;
}
