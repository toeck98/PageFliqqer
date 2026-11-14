import { describe, expect, it } from 'vitest';
import { backgroundColor, foregroundFor, hasFilter, overlayFor } from './display-filters.ts';
import { BACKGROUNDS, MAX_SEPIA, MIN_BRIGHTNESS } from './prefs.ts';

describe('Anzeigefilter (FR-606)', () => {
	it('ohne Filter keine Ebenen', () => {
		expect(overlayFor(1, 0)).toEqual({ dimOpacity: 0, sepiaOpacity: 0 });
		expect(hasFilter(1, 0)).toBe(false);
	});

	it('dunkelt über die Deckkraft einer schwarzen Ebene ab', () => {
		expect(overlayFor(0.6, 0).dimOpacity).toBeCloseTo(0.4);
		expect(hasFilter(0.6, 0)).toBe(true);
	});

	it('begrenzt Helligkeit und Sepia auf lesbare Werte', () => {
		expect(overlayFor(0, 0).dimOpacity).toBeCloseTo(1 - MIN_BRIGHTNESS);
		expect(overlayFor(5, 0).dimOpacity).toBe(0);
		expect(overlayFor(1, 3).sepiaOpacity).toBe(MAX_SEPIA);
		expect(overlayFor(1, -1).sepiaOpacity).toBe(0);
	});

	it('behandelt ungültige Zahlen wie "kein Filter"-nahe Grenzwerte, ohne zu werfen', () => {
		expect(() => overlayFor(NaN, NaN)).not.toThrow();
		expect(overlayFor(NaN, NaN).sepiaOpacity).toBe(0);
	});

	it('liefert für jede Hintergrundwahl eine Farbe und lesbare Schriftfarbe', () => {
		for (const background of BACKGROUNDS) {
			expect(backgroundColor(background)).toMatch(/^#[0-9a-f]{6}$/);
		}
		expect(foregroundFor('black')).toBe('#ffffff');
		expect(foregroundFor('dark')).toBe('#ffffff');
		expect(foregroundFor('white')).toBe('#000000');
		expect(foregroundFor('paper')).toBe('#000000');
	});

	it('fällt bei unbekanntem Hintergrund auf Schwarz zurück', () => {
		expect(backgroundColor('lila' as never)).toBe('#000000');
	});
});
