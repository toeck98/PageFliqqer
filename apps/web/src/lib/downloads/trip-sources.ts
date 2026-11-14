// Reisemodus (T-610): Kandidaten und Rahmenbedingungen für die Auswahllogik (trip-plan.ts) einsammeln.
//
// Online werden "Weiterlesen", die Leselisten und die betroffenen Serien vorher aufgefrischt, damit der
// Vorschlag aktuell ist. Danach liest alles aus dem lokalen Spiegel. Ohne Netz gilt der letzte Stand;
// geladen werden kann dann nichts, die Oberfläche weist darauf hin.

import { SETTINGS, readSetting } from '#lib/app/settings.ts';
import { mirrorSeries, syncSeriesDetail, type SyncDeps } from '#lib/library/cache.ts';
import { chapterProgress } from '#lib/library/progress.ts';
import { HOME_ON_DECK_KEY } from '#lib/library/queries.ts';
import { syncAllReadingLists } from '#lib/library/reading-lists.ts';
import { loadPace, pagesPerHour, paceIsMeasured } from '#lib/reader/pace.ts';
import { orderSeriesChapters } from '#lib/reader/context.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import { budgetBytes, estimateNeed } from '#lib/storage/budget.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import { loadRuleItems } from './maintenance.ts';
import { itemState, type RuleItem } from './rules.ts';
import type { TripCandidate, TripInput } from './trip-plan.ts';

/** Wie viele "Weiterlesen"-Serien in den Vorschlag eingehen. */
export const MAX_CONTINUE_SERIES = 8;
/** Für so viele Kandidaten wird die Größe bei der Quelle erfragt (der Rest bleibt geschätzt). */
export const MAX_SIZE_QUERIES = 30;
const SIZE_CONCURRENCY = 4;

export type TripRepos = Pick<
	Repos,
	| 'series'
	| 'chapters'
	| 'volumes'
	| 'readingLists'
	| 'progress'
	| 'downloads'
	| 'downloadRules'
	| 'settings'
>;

export interface TripSourceDeps {
	repos: TripRepos;
	/** Quelle und Uhr für das Auffrischen; ohne Quelle liest alles nur lokal. */
	sync?: SyncDeps;
	isOnline(): boolean;
	freeBytes(): Promise<number | null>;
}

/** Frischt "Weiterlesen", Leselisten und die betroffenen Serien auf; Fehler sind nicht fatal. */
export async function refreshForTrip(deps: TripSourceDeps, signal?: AbortSignal): Promise<void> {
	const { sync } = deps;
	if (!sync || !deps.isOnline()) return;
	try {
		const deck = await sync.source.onDeck({ pageNumber: 1, pageSize: 24, signal });
		await mirrorSeries(sync, deck.items);
		await sync.repos.settings.set(
			HOME_ON_DECK_KEY,
			deck.items.map((s) => s.key)
		);
		for (const series of deck.items.slice(0, MAX_CONTINUE_SERIES)) {
			await syncSeriesDetail(sync, series.key, signal).catch(() => undefined);
		}
	} catch {
		// Ohne Netz oder bei einem Fehler zählt der lokale Stand.
	}
	try {
		await syncAllReadingLists(sync, signal);
	} catch {
		// dito
	}
}

interface RawItem {
	item: RuleItem;
	title: string;
	number?: string;
	seriesName: string;
	origin: TripCandidate['origin'];
}

/** Die Kapitel einer Serie ab dem ersten ungelesenen, in Lesereihenfolge. */
async function seriesItems(repos: TripRepos, seriesKey: ContentKey): Promise<RawItem[]> {
	const [series, volumes, chapters] = await Promise.all([
		repos.series.get(seriesKey),
		repos.volumes.bySeries(seriesKey),
		repos.chapters.bySeries(seriesKey)
	]);
	const ordered = orderSeriesChapters(volumes, chapters);
	const progress = await repos.progress.getMany(ordered.map((c) => c.id));
	const items = ordered.map((c, index): RawItem => {
		const local = progress[index];
		return {
			item: {
				chapterKey: c.id,
				pages: c.pages,
				pagesRead: c.pagesRead,
				progress: local ? { pageNum: local.pageNum, dirty: local.dirty } : undefined
			},
			title: c.title,
			number: c.number,
			seriesName: series?.name ?? '',
			origin: 'continue'
		};
	});
	const first = items.findIndex((i) => itemState(i.item) !== 'read');
	return first < 0 ? [] : items.slice(first);
}

/** Die Einträge der Leselisten, die angefangen, aber nicht fertig gelesen sind, ab dem ersten offenen. */
async function listItems(repos: TripRepos): Promise<RawItem[]> {
	const out: RawItem[] = [];
	for (const list of await repos.readingLists.list()) {
		const entries = await repos.readingLists.items(list.id);
		const progress = await repos.progress.getMany(entries.map((e) => e.chapterId));
		const states = entries.map((e, index) => {
			const local = progress[index];
			return chapterProgress(e.pagesTotal, e.pagesRead ?? 0, local).state;
		});
		const started = states.some((s) => s !== 'unread');
		const done = states.every((s) => s === 'read');
		if (!started || done) continue;
		entries.forEach((e, index) => {
			const local = progress[index];
			out.push({
				item: {
					chapterKey: e.chapterId,
					pages: e.pagesTotal,
					pagesRead: e.pagesRead,
					progress: local ? { pageNum: local.pageNum, dirty: local.dirty } : undefined
				},
				title: e.title,
				seriesName: e.seriesName,
				origin: 'list'
			});
		});
	}
	return out;
}

/** Die Elemente der aktiven Download-Regeln. */
async function ruleItems(repos: TripRepos): Promise<RawItem[]> {
	const out: RawItem[] = [];
	for (const rule of await repos.downloadRules.list()) {
		if (!rule.enabled) continue;
		const items = await loadRuleItems(repos, rule);
		const names = new Map<ContentKey, { title: string; number: string; series: string }>();
		for (const chapter of await repos.chapters.getMany(items.map((i) => i.chapterKey))) {
			if (!chapter) continue;
			const series = await repos.series.get(chapter.seriesId);
			names.set(chapter.id, {
				title: chapter.title,
				number: chapter.number,
				series: series?.name ?? ''
			});
		}
		for (const item of items) {
			const name = names.get(item.chapterKey);
			out.push({
				item,
				title: name?.title ?? '',
				number: name?.number,
				seriesName: name?.series ?? '',
				origin: 'rule'
			});
		}
	}
	return out;
}

/**
 * Sammelt die Kandidaten für den Vorschlag: "Weiterlesen" (nur Serien mit Fortschritt oder aus der Liste
 * der Startseite), Leselisten mit Fortschritt und Serien mit Download-Regel. Größen sind geschätzt; ist
 * `refineSize` gegeben, werden sie für die ersten Kandidaten bei der Quelle erfragt (A-32).
 */
export async function loadTripCandidates(
	deps: TripSourceDeps,
	options: {
		refineSize?: (chapterKey: ContentKey) => Promise<number | null>;
	} = {}
): Promise<TripCandidate[]> {
	const { repos } = deps;
	const deckKeys = await repos.settings.get<ContentKey[]>(HOME_ON_DECK_KEY);
	const keys = Array.isArray(deckKeys)
		? deckKeys.filter((k): k is string => typeof k === 'string').slice(0, MAX_CONTINUE_SERIES)
		: [];

	const raw: RawItem[] = [];
	for (const key of keys) raw.push(...(await seriesItems(repos, key)));
	raw.push(...(await listItems(repos)));
	raw.push(...(await ruleItems(repos)));

	const downloads = await repos.downloads.list();
	const complete = downloads.filter((d) => d.state === 'complete');
	const local = new Set(complete.map((d) => d.chapterId));

	const candidates: TripCandidate[] = raw.map(({ item, title, number, seriesName, origin }) => {
		const state = itemState(item);
		return {
			chapterKey: item.chapterKey,
			title,
			number,
			seriesName,
			pages: item.pages,
			pagesRead: state === 'read' ? item.pages : Math.min(item.pages, item.pagesRead ?? 0),
			readState: state,
			origin,
			estimatedBytes: estimateNeed(null, item.pages, complete),
			local: local.has(item.chapterKey)
		};
	});

	if (options.refineSize) {
		const todo = candidates
			.filter((c) => !c.local && c.readState !== 'read')
			.slice(0, MAX_SIZE_QUERIES);
		let next = 0;
		await Promise.all(
			Array.from({ length: SIZE_CONCURRENCY }, async () => {
				while (next < todo.length) {
					const candidate = todo[next++];
					if (!candidate) return;
					const bytes = await options.refineSize?.(candidate.chapterKey).catch(() => null);
					if (bytes !== null && bytes !== undefined && bytes > 0) candidate.estimatedBytes = bytes;
				}
			})
		);
	}
	return candidates;
}

export interface TripEnvironment extends Pick<
	TripInput,
	'pagesPerHour' | 'freeBytes' | 'budgetRemainingBytes'
> {
	/** Das Tempo stammt aus eigenen Lesezeiten (sonst Standardwert). */
	paceMeasured: boolean;
}

/** Lesetempo, freier Speicher und Budget für die Auswahl. */
export async function loadTripEnvironment(
	deps: Pick<TripSourceDeps, 'repos' | 'freeBytes'>
): Promise<TripEnvironment> {
	const [pace, free, budgetGb, used] = await Promise.all([
		loadPace(deps.repos),
		deps.freeBytes(),
		readSetting(deps.repos, SETTINGS.storageBudgetGb),
		deps.repos.downloads.totalBytes()
	]);
	const budget = budgetBytes(budgetGb);
	return {
		pagesPerHour: pagesPerHour(pace),
		paceMeasured: paceIsMeasured(pace),
		freeBytes: free,
		budgetRemainingBytes: budget === null ? null : Math.max(0, budget - used)
	};
}
