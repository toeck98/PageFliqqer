// Zwischenseite am Kapitelende (T-604, FR-608): reine Logik.
//
// Am Ende eines Kapitels zeigt der Reader eine Zwischenseite mit dem nächsten Kapitel (im Leselisten-
// Kontext dem nächsten Listeneintrag), dessen Verfügbarkeit und einem Download-Knopf. Weiterwischen oder
// "Weiterlesen" öffnet es. Dieses Modul entscheidet, was die Seite zeigt und wie eine Wischgeste gedeutet
// wird.

import type { Neighbor } from './context.ts';
import type { ReadingDirection } from './spreads.ts';

export type EndAvailability =
	/** Das Kapitel lässt sich öffnen (online oder heruntergeladen). */
	| 'available'
	/** Ohne Netz und nicht heruntergeladen. */
	| 'offline-missing'
	/** Es gibt kein weiteres Kapitel. */
	| 'none'
	/** Ohne Netz und ohne lokale Angaben nicht bestimmbar. */
	| 'unknown';

export interface EndView {
	availability: EndAvailability;
	/** Soll der Download-Knopf erscheinen? Nur, wenn das Kapitel existiert und noch nicht lokal ist. */
	canDownload: boolean;
	/** Darf "Weiterlesen" das nächste Kapitel öffnen? */
	canOpen: boolean;
}

/** Was die Zwischenseite zum Nachbarn zeigt. `downloaded`: vollständig lokal vorhanden. */
export function endView(next: Neighbor | undefined, downloaded: boolean, online: boolean): EndView {
	if (!next || next.status === 'unknown') {
		return { availability: 'unknown', canDownload: false, canOpen: false };
	}
	if (next.status === 'none') return { availability: 'none', canDownload: false, canOpen: false };
	// 'found' (online bestimmt oder lokal geordnet) und 'unavailable' (ohne Netz, nicht heruntergeladen)
	const readable = downloaded || (online && next.status === 'found');
	return {
		availability: readable ? 'available' : 'offline-missing',
		// Herunterladen geht nur mit Netz; ohne Netz wäre der Knopf wirkungslos.
		canDownload: !downloaded && online,
		canOpen: readable
	};
}

/** Mindestweg einer Wischgeste in Pixeln. */
export const END_SWIPE_MIN_PX = 48;

/**
 * Deutet eine Wischgeste auf der Zwischenseite. "Weiter" ist die Richtung, in die geblättert wird:
 * links nach rechts → nach links wischen, rechts nach links → nach rechts wischen, vertikal und Webtoon
 * → nach oben wischen. Die Gegenrichtung heißt "zurück" (zum Kapitel).
 */
export function endSwipe(
	dx: number,
	dy: number,
	direction: ReadingDirection,
	minPx = END_SWIPE_MIN_PX
): 'next' | 'prev' | null {
	const vertical = direction === 'vertical' || direction === 'webtoon';
	const main = vertical ? dy : dx;
	const cross = vertical ? dx : dy;
	if (Math.abs(main) < minPx || Math.abs(main) < Math.abs(cross)) return null;
	// Nach links (dx < 0) bzw. nach oben (dy < 0) heißt "vor"; bei rechts-nach-links ist es umgekehrt.
	const forward = direction === 'rtl' ? main > 0 : main < 0;
	return forward ? 'next' : 'prev';
}
