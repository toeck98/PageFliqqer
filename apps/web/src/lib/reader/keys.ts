// Tastatursteuerung für angeschlossene Tastaturen (T-206, FR-210). Reine Zuordnung Taste → Aktion.

import type { ReadingDirection } from './spreads.ts';

export type KeyAction = 'next' | 'prev' | 'first' | 'last' | 'escape';

export interface KeyInput {
	key: string;
	shiftKey?: boolean;
	altKey?: boolean;
	ctrlKey?: boolean;
	metaKey?: boolean;
}

/**
 * Aktion zu einer Taste oder undefined. Pfeiltasten folgen der Leserichtung (bei rtl bedeutet links "weiter",
 * bei vertikal blättern oben und unten). Leertaste blättert vor, Umschalt+Leertaste zurück; Pos1 und Ende
 * springen zur ersten und letzten Seite. Im Scroll-Modus (webtoon) bleiben Pfeile und Leertaste beim Browser,
 * damit das Scrollen funktioniert. Tastenkombinationen mit Strg, Alt oder Meta werden nie abgefangen.
 */
export function keyAction(input: KeyInput, direction: ReadingDirection): KeyAction | undefined {
	if (input.ctrlKey || input.altKey || input.metaKey) return undefined;
	switch (input.key) {
		case 'Escape':
			return 'escape';
		case 'Home':
			return 'first';
		case 'End':
			return 'last';
		default:
	}
	if (direction === 'webtoon') return undefined;
	switch (input.key) {
		case ' ':
		case 'Spacebar':
			return input.shiftKey ? 'prev' : 'next';
		case 'PageDown':
			return 'next';
		case 'PageUp':
			return 'prev';
		case 'ArrowRight':
			if (direction === 'vertical') return undefined;
			return direction === 'rtl' ? 'prev' : 'next';
		case 'ArrowLeft':
			if (direction === 'vertical') return undefined;
			return direction === 'rtl' ? 'next' : 'prev';
		case 'ArrowDown':
			return direction === 'vertical' ? 'next' : undefined;
		case 'ArrowUp':
			return direction === 'vertical' ? 'prev' : undefined;
		default:
			return undefined;
	}
}

/** Ob das Ziel per Leertaste oder Enter ausgelöst wird (Schaltfläche, Link): dann gehört ihm die Leertaste. */
export function isActivatable(target: { tagName?: string } | null): boolean {
	const tag = target?.tagName?.toLowerCase();
	return tag === 'button' || tag === 'a' || tag === 'summary';
}

/** Ob das Ereignisziel selbst Tastatureingaben braucht (Eingabefeld, Regler, Auswahl): dann nicht abfangen. */
export function isTypingTarget(
	target: { tagName?: string; isContentEditable?: boolean } | null
): boolean {
	if (!target) return false;
	if (target.isContentEditable) return true;
	const tag = target.tagName?.toLowerCase();
	return tag === 'input' || tag === 'textarea' || tag === 'select';
}
