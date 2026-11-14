// Breite Seiten im Hochformat teilen (T-604, FR-609).
//
// Eine Doppelseite (breites Scan) ist im Hochformat winzig. Mit der Einstellung "Breite Seiten teilen"
// zeigt der Reader sie in zwei Hälften nacheinander: zuerst die Hälfte, die zuerst gelesen wird (bei
// links nach rechts die linke, bei rechts nach links die rechte), dann die andere. Die Seitennummer
// bleibt dieselbe; nur die Hälfte (0 oder 1) wechselt. Reine Funktionen ohne Abhängigkeiten.

import type { ReadingDirection } from './spreads.ts';

export type Half = 0 | 1;

/** Ab diesem Seitenverhältnis (Breite / Höhe) gilt eine Seite ohne Angabe von Kavita als breit. */
export const WIDE_RATIO = 1.15;

/** Ist die Seite breit genug, um geteilt zu werden? `isWide` kommt von der Quelle, sonst gilt das Maß. */
export function isSplittable(
	isWide: boolean | undefined,
	size: { width: number; height: number } | undefined
): boolean {
	if (isWide) return true;
	return !!size && size.height > 0 && size.width / size.height >= WIDE_RATIO;
}

/** Wird geteilt? Nur im Hochformat, bei Einzelseiten-Ansicht und eingeschalteter Einstellung. */
export function splitActive(options: {
	enabled: boolean;
	landscape: boolean;
	layout: 'single' | 'double';
	direction: ReadingDirection;
}): boolean {
	return (
		options.enabled &&
		!options.landscape &&
		options.layout === 'single' &&
		(options.direction === 'ltr' || options.direction === 'rtl')
	);
}

export interface SplitState {
	page: number;
	half: Half;
}

export type SplitStep =
	/** Innerhalb der Seite: nur die Hälfte wechselt. */
	| { kind: 'half'; half: Half }
	/** Zur Nachbarseite; `half` ist die Hälfte, mit der sie beginnt. */
	| { kind: 'page'; page: number; half: Half }
	/** Über Anfang oder Ende hinaus: Kapitelwechsel. */
	| { kind: 'edge' };

/**
 * Nächster Schritt beim Blättern. `splittable(page)` sagt, ob eine Seite geteilt gezeigt wird. Beim
 * Zurückblättern in eine geteilte Seite erscheint zuerst deren zweite Hälfte (so liest man rückwärts).
 */
export function splitStep(
	state: SplitState,
	which: 'next' | 'prev',
	pageCount: number,
	splittable: (page: number) => boolean
): SplitStep {
	const here = splittable(state.page);
	if (here && which === 'next' && state.half === 0) return { kind: 'half', half: 1 };
	if (here && which === 'prev' && state.half === 1) return { kind: 'half', half: 0 };

	const target = state.page + (which === 'next' ? 1 : -1);
	if (target < 0 || target >= pageCount) return { kind: 'edge' };
	return { kind: 'page', page: target, half: which === 'prev' && splittable(target) ? 1 : 0 };
}

/**
 * Welche Seite der Breitseite steht gerade im Bild? 'left' oder 'right'. Die erste Hälfte (half = 0) ist
 * bei links nach rechts die linke, bei rechts nach links die rechte.
 */
export function visibleSide(half: Half, direction: ReadingDirection): 'left' | 'right' {
	const rtl = direction === 'rtl';
	return (half === 0) !== rtl ? 'left' : 'right';
}
