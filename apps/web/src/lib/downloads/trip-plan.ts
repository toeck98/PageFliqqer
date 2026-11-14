// Reisemodus (T-610, FR-615): Auswahllogik als reine Funktion.
//
// Der Nutzer gibt die Dauer der Reise an. Aus den Kandidaten (zuerst "Weiterlesen", dann Leselisten mit
// Fortschritt, dann Serien mit Download-Regel) wählt der Plan so viele ungelesene Kapitel, dass das Lesetempo
// (Seiten pro Stunde, gemessen oder Standard) für die Reise reicht, solange sie in den freien Speicher und
// das Speicherbudget passen. Der Nutzer kann Einträge vor dem Start ab- und hinzuwählen; `summarizeTrip`
// rechnet die Summen dazu neu.

import type { ReadState } from '#lib/library/progress.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import { READ_AHEAD_RESERVE_BYTES } from './read-ahead.ts';

/** Woher ein Vorschlag stammt (Reihenfolge = Rang). */
export type TripOrigin = 'continue' | 'list' | 'rule';
export const TRIP_ORIGIN_RANK: Record<TripOrigin, number> = { continue: 0, list: 1, rule: 2 };

export const MIN_TRIP_HOURS = 0.5;
export const MAX_TRIP_HOURS = 48;

export interface TripCandidate {
	chapterKey: ContentKey;
	title: string;
	/** Kapitelnummer, falls kein Titel da ist (die Oberfläche formatiert "Kapitel 3"). */
	number?: string;
	seriesName: string;
	/** Seiten insgesamt. */
	pages: number;
	/** Schon gelesene Seiten (angefangenes Kapitel). */
	pagesRead: number;
	readState: ReadState;
	origin: TripOrigin;
	/** Geschätzte Größe in Byte, wenn es noch geladen werden muss. */
	estimatedBytes: number;
	/** Schon vollständig auf dem Gerät (kostet keinen Platz, zählt aber zur Lesezeit). */
	local: boolean;
}

export interface TripInput {
	hours: number;
	pagesPerHour: number;
	/** In Prioritätsreihenfolge (Duplikate werden entfernt, der erste Eintrag zählt). */
	candidates: readonly TripCandidate[];
	/** Freier Speicher laut Browser; null, wenn unbekannt (dann wird nicht begrenzt). */
	freeBytes: number | null;
	/** Platz, der laut Speicherbudget noch bleibt; null ohne Budget. */
	budgetRemainingBytes: number | null;
	reserveBytes?: number;
}

export type TripSkip = 'space' | 'budget' | 'enough';

export interface TripItem extends TripCandidate {
	/** Von Anfang an ausgewählt (der Plan hält es für nötig). */
	selected: boolean;
	/** Warum ein Kandidat nicht vorausgewählt ist. */
	skipped?: TripSkip;
	/** Ungelesene Seiten, die dieses Kapitel zur Lesezeit beiträgt. */
	unreadPages: number;
}

export interface TripSummary {
	chapters: number;
	/** Zu lesende Seiten der Auswahl. */
	pages: number;
	/** Lesezeit der Auswahl in Stunden bei dem angenommenen Tempo. */
	hours: number;
	/** Noch zu ladende Bytes der Auswahl. */
	bytes: number;
	/** Verfügbar für den Reisemodus (freier Speicher abzüglich Reserve, begrenzt durch das Budget); null: unbekannt. */
	availableBytes: number | null;
	/** Passt die Auswahl in den verfügbaren Platz? */
	fits: boolean;
	/** Wie viel Platz fehlt (0, wenn es passt). */
	shortBy: number;
	/** Reicht die Lesezeit für die Reise? */
	coversTrip: boolean;
}

export interface TripPlan {
	items: TripItem[];
	targetPages: number;
	summary: TripSummary;
}

/** Dauer in Stunden in den erlaubten Bereich bringen; ungültige Werte werden zu einer Stunde. */
export function clampHours(hours: number): number {
	if (!Number.isFinite(hours)) return 1;
	return Math.min(MAX_TRIP_HOURS, Math.max(MIN_TRIP_HOURS, hours));
}

/** Seiten, die für die Reise zu lesen sind. */
export function targetPagesFor(hours: number, pagesPerHour: number): number {
	return Math.ceil(clampHours(hours) * Math.max(1, pagesPerHour));
}

/** Ungelesene Seiten eines Kapitels (ein gelesenes trägt nichts bei). */
export function unreadPagesOf(c: Pick<TripCandidate, 'pages' | 'pagesRead' | 'readState'>): number {
	if (c.readState === 'read') return 0;
	return Math.max(0, c.pages - Math.max(0, c.pagesRead));
}

/** Verfügbarer Platz: freier Speicher minus Reserve, höchstens so viel wie das Budget noch zulässt. */
export function availableBytes(
	freeBytes: number | null,
	budgetRemainingBytes: number | null,
	reserveBytes = READ_AHEAD_RESERVE_BYTES
): number | null {
	const free = freeBytes === null ? null : Math.max(0, freeBytes - reserveBytes);
	const budget = budgetRemainingBytes === null ? null : Math.max(0, budgetRemainingBytes);
	if (free === null) return budget;
	if (budget === null) return free;
	return Math.min(free, budget);
}

/** Rechnet Summen für eine Auswahl von Einträgen. */
export function summarizeTrip(
	items: readonly TripItem[],
	selected: ReadonlySet<ContentKey>,
	input: Pick<
		TripInput,
		'hours' | 'pagesPerHour' | 'freeBytes' | 'budgetRemainingBytes' | 'reserveBytes'
	>
): TripSummary {
	const chosen = items.filter((item) => selected.has(item.chapterKey));
	const pages = chosen.reduce((sum, item) => sum + item.unreadPages, 0);
	const bytes = chosen.reduce((sum, item) => sum + (item.local ? 0 : item.estimatedBytes), 0);
	const available = availableBytes(input.freeBytes, input.budgetRemainingBytes, input.reserveBytes);
	const fits = available === null || bytes <= available;
	const pph = Math.max(1, input.pagesPerHour);
	return {
		chapters: chosen.length,
		pages,
		hours: pages / pph,
		bytes,
		availableBytes: available,
		fits,
		shortBy: fits || available === null ? 0 : bytes - available,
		coversTrip: pages >= targetPagesFor(input.hours, pph)
	};
}

/**
 * Wählt Kapitel für die Reise. Die Kandidaten werden nach Herkunft (Weiterlesen, Leselisten, Regeln) und
 * dann in ihrer Reihenfolge durchgegangen; Gelesenes und Doppelte entfallen. Ausgewählt wird, bis die
 * Lesezeit reicht; was nicht mehr in den Platz passt, bleibt zur Auswahl von Hand stehen (nicht
 * vorausgewählt, mit Grund). Alle gültigen Kandidaten erscheinen im Ergebnis, damit der Nutzer hinzuwählen
 * kann.
 */
export function planTrip(input: TripInput): TripPlan {
	const targetPages = targetPagesFor(input.hours, input.pagesPerHour);
	const available = availableBytes(input.freeBytes, input.budgetRemainingBytes, input.reserveBytes);
	// Die engere Grenze nennt den Grund: das Budget oder der freie Speicher des Geräts.
	const deviceLimit = availableBytes(input.freeBytes, null, input.reserveBytes);
	const limitReason: TripSkip =
		input.budgetRemainingBytes !== null &&
		(deviceLimit === null || Math.max(0, input.budgetRemainingBytes) <= deviceLimit)
			? 'budget'
			: 'space';

	const seen = new Set<ContentKey>();
	// Stabil nach Herkunft ordnen: Array.sort ist stabil, die Reihenfolge innerhalb bleibt.
	const ordered = [...input.candidates]
		.map((c, index) => ({ c, index }))
		.sort(
			(a, b) => TRIP_ORIGIN_RANK[a.c.origin] - TRIP_ORIGIN_RANK[b.c.origin] || a.index - b.index
		)
		.map(({ c }) => c);

	const items: TripItem[] = [];
	let pages = 0;
	let bytes = 0;
	for (const candidate of ordered) {
		if (seen.has(candidate.chapterKey)) continue;
		seen.add(candidate.chapterKey);
		const unreadPages = unreadPagesOf(candidate);
		if (unreadPages <= 0) continue;

		const cost = candidate.local ? 0 : Math.max(0, candidate.estimatedBytes);
		let skipped: TripSkip | undefined;
		if (pages >= targetPages) skipped = 'enough';
		else if (available !== null && bytes + cost > available) skipped = limitReason;
		const selected = skipped === undefined;
		if (selected) {
			pages += unreadPages;
			bytes += cost;
		}
		items.push({ ...candidate, selected, skipped, unreadPages });
	}

	const selectedKeys = new Set(items.filter((i) => i.selected).map((i) => i.chapterKey));
	return { items, targetPages, summary: summarizeTrip(items, selectedKeys, input) };
}

/** Die Kapitel, die für die Reise noch geladen werden müssen (ausgewählt und nicht lokal). */
export function chaptersToDownload(
	items: readonly TripItem[],
	selected: ReadonlySet<ContentKey>
): ContentKey[] {
	return items.filter((i) => selected.has(i.chapterKey) && !i.local).map((i) => i.chapterKey);
}
