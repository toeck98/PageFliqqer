import { describe, expect, it } from 'vitest';
import { isSplittable, splitActive, splitStep, visibleSide } from './split.ts';

const wide =
	(...pages: number[]) =>
	(page: number) =>
		pages.includes(page);

describe('Breite Seiten teilen (FR-609)', () => {
	describe('isSplittable', () => {
		it('übernimmt die Angabe der Quelle, sonst gilt das Seitenverhältnis', () => {
			expect(isSplittable(true, undefined)).toBe(true);
			expect(isSplittable(false, { width: 2000, height: 1000 })).toBe(true);
			expect(isSplittable(undefined, { width: 1000, height: 1500 })).toBe(false);
			expect(isSplittable(undefined, undefined)).toBe(false);
			expect(isSplittable(undefined, { width: 100, height: 0 })).toBe(false);
		});
	});

	describe('splitActive', () => {
		const base = { enabled: true, landscape: false, layout: 'single' as const };
		it('nur im Hochformat, bei Einzelseiten und blätterndem Lesen', () => {
			expect(splitActive({ ...base, direction: 'ltr' })).toBe(true);
			expect(splitActive({ ...base, direction: 'rtl' })).toBe(true);
			expect(splitActive({ ...base, direction: 'ltr', landscape: true })).toBe(false);
			expect(splitActive({ ...base, direction: 'ltr', enabled: false })).toBe(false);
			expect(splitActive({ ...base, direction: 'vertical' })).toBe(false);
			expect(splitActive({ ...base, direction: 'ltr', layout: 'double' })).toBe(false);
		});
	});

	describe('splitStep', () => {
		const wide2 = wide(2);

		it('blättert normale Seiten wie gewohnt', () => {
			expect(splitStep({ page: 0, half: 0 }, 'next', 5, wide2)).toEqual({
				kind: 'page',
				page: 1,
				half: 0
			});
			expect(splitStep({ page: 1, half: 0 }, 'prev', 5, wide2)).toEqual({
				kind: 'page',
				page: 0,
				half: 0
			});
		});

		it('zeigt eine breite Seite in zwei Schritten', () => {
			expect(splitStep({ page: 2, half: 0 }, 'next', 5, wide2)).toEqual({ kind: 'half', half: 1 });
			expect(splitStep({ page: 2, half: 1 }, 'next', 5, wide2)).toEqual({
				kind: 'page',
				page: 3,
				half: 0
			});
		});

		it('zurück: zuerst die zweite Hälfte, dann die erste, dann die Seite davor', () => {
			expect(splitStep({ page: 3, half: 0 }, 'prev', 5, wide2)).toEqual({
				kind: 'page',
				page: 2,
				half: 1
			});
			expect(splitStep({ page: 2, half: 1 }, 'prev', 5, wide2)).toEqual({ kind: 'half', half: 0 });
			expect(splitStep({ page: 2, half: 0 }, 'prev', 5, wide2)).toEqual({
				kind: 'page',
				page: 1,
				half: 0
			});
		});

		it('meldet den Rand erst nach der letzten Hälfte', () => {
			expect(splitStep({ page: 4, half: 0 }, 'next', 5, wide(4))).toEqual({
				kind: 'half',
				half: 1
			});
			expect(splitStep({ page: 4, half: 1 }, 'next', 5, wide(4))).toEqual({ kind: 'edge' });
			expect(splitStep({ page: 0, half: 0 }, 'prev', 5, wide2)).toEqual({ kind: 'edge' });
		});

		it('zwei breite Seiten hintereinander', () => {
			const w = wide(1, 2);
			expect(splitStep({ page: 1, half: 1 }, 'next', 5, w)).toEqual({
				kind: 'page',
				page: 2,
				half: 0
			});
			expect(splitStep({ page: 2, half: 0 }, 'prev', 5, w)).toEqual({
				kind: 'page',
				page: 1,
				half: 1
			});
		});
	});

	describe('visibleSide', () => {
		it('links nach rechts: erst links, dann rechts', () => {
			expect(visibleSide(0, 'ltr')).toBe('left');
			expect(visibleSide(1, 'ltr')).toBe('right');
		});
		it('rechts nach links: erst rechts, dann links', () => {
			expect(visibleSide(0, 'rtl')).toBe('right');
			expect(visibleSide(1, 'rtl')).toBe('left');
		});
	});
});
