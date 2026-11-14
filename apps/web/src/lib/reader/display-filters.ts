// Anzeigefilter des Readers (T-604, FR-606): reine Berechnung der CSS-Ebene.
//
// Abdunkeln und Sepia liegen als halbtransparente Ebenen über den Seiten (pointer-events: none). Die
// Seitenbilder selbst werden nicht neu gezeichnet; der Browser überlagert nur zwei Ebenen. Das hält das
// Blättern flüssig (FR-606: keine spürbare Verzögerung) und geht unter die Systemhelligkeit, weil die
// Ebene schwarz über das Bild gelegt wird.

import { BACKGROUND_COLORS, MAX_SEPIA, MIN_BRIGHTNESS, type BackgroundPref } from './prefs.ts';

export interface FilterOverlay {
	/** Deckkraft der schwarzen Ebene (0 = keine). */
	dimOpacity: number;
	/** Deckkraft der Sepia-Ebene (0 = keine). */
	sepiaOpacity: number;
}

/** Sepia-Farbe, per multiply über das Bild gelegt. */
export const SEPIA_COLOR = '#b98b4a';

const clamp = (value: number, min: number, max: number): number =>
	Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;

/** Berechnet die Ebenen aus Helligkeit (1 = unverändert) und Sepia (0 = aus). */
export function overlayFor(brightness: number, sepia: number): FilterOverlay {
	const b = clamp(brightness, MIN_BRIGHTNESS, 1);
	const s = clamp(sepia, 0, MAX_SEPIA);
	return {
		dimOpacity: Math.round((1 - b) * 1000) / 1000,
		sepiaOpacity: Math.round(s * 1000) / 1000
	};
}

/** Ist überhaupt ein Filter aktiv? Sonst rendert die Oberfläche keine Ebenen. */
export function hasFilter(brightness: number, sepia: number): boolean {
	const o = overlayFor(brightness, sepia);
	return o.dimOpacity > 0 || o.sepiaOpacity > 0;
}

/** Hintergrundfarbe zur Wahl; unbekannte Werte fallen auf Schwarz zurück. */
export function backgroundColor(background: BackgroundPref): string {
	return BACKGROUND_COLORS[background] ?? BACKGROUND_COLORS.black;
}

/** Schrift- und Symbolfarbe, die auf dem Hintergrund lesbar bleibt (relative Helligkeit nach WCAG). */
export function foregroundFor(background: BackgroundPref): '#ffffff' | '#000000' {
	const hex = backgroundColor(background).slice(1);
	const channel = (offset: number) => {
		const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
	return luminance > 0.4 ? '#000000' : '#ffffff';
}
