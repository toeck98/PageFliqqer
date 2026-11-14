import { describe, expect, it } from 'vitest';
import { isActivatable, isTypingTarget, keyAction } from './keys.ts';

describe('Tastatursteuerung', () => {
	it('links nach rechts: rechts weiter, links zurück', () => {
		expect(keyAction({ key: 'ArrowRight' }, 'ltr')).toBe('next');
		expect(keyAction({ key: 'ArrowLeft' }, 'ltr')).toBe('prev');
	});

	it('rechts nach links: links weiter, rechts zurück', () => {
		expect(keyAction({ key: 'ArrowLeft' }, 'rtl')).toBe('next');
		expect(keyAction({ key: 'ArrowRight' }, 'rtl')).toBe('prev');
	});

	it('vertikal: unten weiter, oben zurück, seitliche Pfeile frei', () => {
		expect(keyAction({ key: 'ArrowDown' }, 'vertical')).toBe('next');
		expect(keyAction({ key: 'ArrowUp' }, 'vertical')).toBe('prev');
		expect(keyAction({ key: 'ArrowLeft' }, 'vertical')).toBeUndefined();
		expect(keyAction({ key: 'ArrowDown' }, 'ltr')).toBeUndefined();
	});

	it('Leertaste blättert vor, Umschalt+Leertaste zurück; Bild auf/ab ebenso', () => {
		expect(keyAction({ key: ' ' }, 'ltr')).toBe('next');
		expect(keyAction({ key: ' ', shiftKey: true }, 'rtl')).toBe('prev');
		expect(keyAction({ key: 'PageDown' }, 'rtl')).toBe('next');
		expect(keyAction({ key: 'PageUp' }, 'vertical')).toBe('prev');
	});

	it('Pos1, Ende und Escape gelten in jeder Richtung', () => {
		for (const direction of ['ltr', 'rtl', 'vertical', 'webtoon'] as const) {
			expect(keyAction({ key: 'Home' }, direction)).toBe('first');
			expect(keyAction({ key: 'End' }, direction)).toBe('last');
			expect(keyAction({ key: 'Escape' }, direction)).toBe('escape');
		}
	});

	it('lässt im Scroll-Modus Pfeile und Leertaste dem Browser', () => {
		expect(keyAction({ key: 'ArrowDown' }, 'webtoon')).toBeUndefined();
		expect(keyAction({ key: ' ' }, 'webtoon')).toBeUndefined();
	});

	it('fängt Tastenkombinationen und andere Tasten nicht ab', () => {
		expect(keyAction({ key: 'ArrowRight', metaKey: true }, 'ltr')).toBeUndefined();
		expect(keyAction({ key: 'ArrowRight', ctrlKey: true }, 'ltr')).toBeUndefined();
		expect(keyAction({ key: 'Home', altKey: true }, 'ltr')).toBeUndefined();
		expect(keyAction({ key: 'a' }, 'ltr')).toBeUndefined();
	});

	it('erkennt Eingabeelemente', () => {
		expect(isTypingTarget({ tagName: 'INPUT' })).toBe(true);
		expect(isTypingTarget({ tagName: 'select' })).toBe(true);
		expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
		expect(isTypingTarget({ tagName: 'BUTTON' })).toBe(false);
		expect(isTypingTarget(null)).toBe(false);
	});

	it('erkennt Schaltflächen und Links, denen die Leertaste gehört', () => {
		expect(isActivatable({ tagName: 'BUTTON' })).toBe(true);
		expect(isActivatable({ tagName: 'a' })).toBe(true);
		expect(isActivatable({ tagName: 'DIV' })).toBe(false);
		expect(isActivatable(null)).toBe(false);
	});
});
