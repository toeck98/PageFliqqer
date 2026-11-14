import { describe, expect, it } from 'vitest';
import {
	buildSpreads,
	createSpreadPlan,
	isDoubleMode,
	plainPages,
	type PageShape,
	type SpreadOptions
} from './spreads.ts';

const base: SpreadOptions = {
	direction: 'ltr',
	layout: 'double',
	offset: false,
	coverAlone: false
};
const opts = (o: Partial<SpreadOptions> = {}): SpreadOptions => ({ ...base, ...o });
/** Seiten mit den angegebenen breiten Indizes. */
const pagesWith = (count: number, wide: number[] = []): PageShape[] =>
	Array.from({ length: count }, (_, i) => ({ isWide: wide.includes(i) }));
const shape = (pages: PageShape[], o?: Partial<SpreadOptions>) =>
	buildSpreads(pages, opts(o)).map((s) => s.pages);

describe('Einzelansicht und Scrollen', () => {
	it('macht aus jeder Seite eine Ansicht', () => {
		expect(shape(plainPages(3), { layout: 'single' })).toEqual([[0], [1], [2]]);
	});

	it('bildet bei scroll, vertical und webtoon keine Paare, auch wenn double gewählt ist', () => {
		expect(shape(plainPages(3), { layout: 'scroll' })).toEqual([[0], [1], [2]]);
		expect(shape(plainPages(3), { direction: 'vertical' })).toEqual([[0], [1], [2]]);
		expect(shape(plainPages(3), { direction: 'webtoon' })).toEqual([[0], [1], [2]]);
		expect(isDoubleMode({ direction: 'vertical', layout: 'double' })).toBe(false);
		expect(isDoubleMode({ direction: 'rtl', layout: 'double' })).toBe(true);
	});

	it('liefert bei leerer Seitenliste keine Ansichten', () => {
		expect(buildSpreads([], base)).toEqual([]);
		const plan = createSpreadPlan([], base);
		expect(plan.spreadOf(0)).toBe(-1);
		expect(plan.firstPageOf(0)).toBe(-1);
	});
});

describe('Doppelseiten links nach rechts', () => {
	it('paart 0/1, 2/3, …', () => {
		expect(shape(plainPages(4))).toEqual([
			[0, 1],
			[2, 3]
		]);
	});

	it('lässt bei ungerader Seitenzahl die letzte Seite allein', () => {
		expect(shape(plainPages(5))).toEqual([[0, 1], [2, 3], [4]]);
	});

	it('stellt die Titelseite einzeln und paart danach 1/2, 3/4', () => {
		expect(shape(plainPages(5), { coverAlone: true })).toEqual([[0], [1, 2], [3, 4]]);
		expect(shape(plainPages(4), { coverAlone: true })).toEqual([[0], [1, 2], [3]]);
	});

	it('verschiebt mit dem Versatz die Paarbildung um eine Seite', () => {
		expect(shape(plainPages(5), { offset: true })).toEqual([[0], [1, 2], [3, 4]]);
	});

	it('addiert Versatz und Titelseite einzeln', () => {
		expect(shape(plainPages(6), { coverAlone: true, offset: true })).toEqual([
			[0],
			[1],
			[2, 3],
			[4, 5]
		]);
	});

	it('behandelt eine einzelne Seite', () => {
		expect(shape(plainPages(1))).toEqual([[0]]);
		expect(shape(plainPages(1), { coverAlone: true, offset: true })).toEqual([[0]]);
	});
});

describe('Doppelseiten rechts nach links', () => {
	it('stellt die niedrigere Seitennummer rechts, die höhere links', () => {
		expect(shape(plainPages(4), { direction: 'rtl' })).toEqual([
			[1, 0],
			[3, 2]
		]);
	});

	it('wendet Titelseite und Versatz wie bei links nach rechts an', () => {
		expect(shape(plainPages(5), { direction: 'rtl', coverAlone: true })).toEqual([
			[0],
			[2, 1],
			[4, 3]
		]);
		expect(shape(plainPages(5), { direction: 'rtl', offset: true })).toEqual([[0], [2, 1], [4, 3]]);
	});

	it('bleibt bei first und last auf Seitennummern bezogen, nicht auf die Anzeigeposition', () => {
		const [spread] = buildSpreads(plainPages(2), opts({ direction: 'rtl' }));
		expect(spread).toMatchObject({ index: 0, pages: [1, 0], first: 0, last: 1 });
	});
});

describe('Breite Seiten', () => {
	it('stehen allein und die Paarbildung beginnt danach neu', () => {
		// Seite 2 ist breit: 0/1 | 2 | 3/4 | 5
		expect(shape(pagesWith(6, [2]))).toEqual([[0, 1], [2], [3, 4], [5]]);
	});

	it('lassen die Seite davor allein, wenn sie sonst mit der breiten Seite gepaart würde', () => {
		// Seite 1 ist breit: 0 steht allein, danach 2/3
		expect(shape(pagesWith(4, [1]))).toEqual([[0], [1], [2, 3]]);
	});

	it('werden bei mehreren breiten Seiten in Folge nie kombiniert', () => {
		expect(shape(pagesWith(6, [1, 2, 3]))).toEqual([[0], [1], [2], [3], [4, 5]]);
		expect(shape(pagesWith(3, [0, 1, 2]))).toEqual([[0], [1], [2]]);
	});

	it('sind auch in der Titelseite-Einzeln-Folge und bei rtl allein', () => {
		expect(shape(pagesWith(5, [2]), { coverAlone: true, direction: 'rtl' })).toEqual([
			[0],
			[1],
			[2],
			[4, 3]
		]);
	});

	it('werden in der Einzelansicht nicht anders behandelt', () => {
		expect(shape(pagesWith(3, [1]), { layout: 'single' })).toEqual([[0], [1], [2]]);
	});
});

describe('Jede Seite genau einmal', () => {
	const directions = ['ltr', 'rtl', 'vertical', 'webtoon'] as const;
	const layouts = ['single', 'double', 'scroll'] as const;

	it('gilt für alle Kombinationen, Seitenzahlen und breite Seiten', () => {
		for (const direction of directions) {
			for (const layout of layouts) {
				for (const offset of [false, true]) {
					for (const coverAlone of [false, true]) {
						for (let count = 0; count <= 9; count++) {
							for (const wide of [[], [0], [count - 1], [2, 3], [1, 4, 5]]) {
								const pages = pagesWith(count, wide);
								const spreads = buildSpreads(pages, { direction, layout, offset, coverAlone });
								const flat = spreads.flatMap((s) => s.pages).sort((a, b) => a - b);
								expect(flat).toEqual(Array.from({ length: count }, (_, i) => i));
								spreads.forEach((s, i) => {
									expect(s.index).toBe(i);
									expect(s.pages.length === 1 || s.pages.length === 2).toBe(true);
									if (s.pages.length === 2) {
										for (const page of s.pages) expect(pages[page]?.isWide).toBe(false);
										expect(s.last).toBe(s.first + 1);
									}
								});
							}
						}
					}
				}
			}
		}
	});
});

describe('Umrechnung zwischen Seite und Ansicht', () => {
	const plan = createSpreadPlan(pagesWith(7, [3]), opts({ coverAlone: true, direction: 'rtl' }));
	// 0 | 2/1 | 3 | 5/4 | 6
	it('findet zu jeder Seite ihre Ansicht', () => {
		expect([0, 1, 2, 3, 4, 5, 6].map((p) => plan.spreadOf(p))).toEqual([0, 1, 1, 2, 3, 3, 4]);
	});

	it('liefert zu jeder Ansicht die niedrigste Seite', () => {
		expect([0, 1, 2, 3, 4].map((i) => plan.firstPageOf(i))).toEqual([0, 1, 3, 4, 6]);
	});

	it('ist umkehrbar: Seite → Ansicht → erste Seite liegt nie hinter der Seite', () => {
		for (let page = 0; page < plan.pageCount; page++) {
			const first = plan.firstPageOf(plan.spreadOf(page));
			expect(first).toBeLessThanOrEqual(page);
			expect(plan.spreadOf(first)).toBe(plan.spreadOf(page));
		}
	});

	it('zieht Werte außerhalb des Bereichs auf den Rand', () => {
		expect(plan.spreadOf(-5)).toBe(0);
		expect(plan.spreadOf(99)).toBe(4);
		expect(plan.firstPageOf(-1)).toBe(0);
		expect(plan.firstPageOf(99)).toBe(6);
	});

	it('erhält die Seite beim Wechsel von Einzel- auf Doppelansicht', () => {
		const pages = plainPages(10);
		const single = createSpreadPlan(pages, opts({ layout: 'single' }));
		const double = createSpreadPlan(pages, opts());
		const current = single.firstPageOf(7);
		expect(double.spreads[double.spreadOf(current)]?.pages).toContain(7);
	});
});
