import { describe, expect, it } from 'vitest';
import {
	MIN_REGION,
	blockAt,
	blocksInRegion,
	fitFontSize,
	isUsableRegion,
	locateOnPage,
	mergeBlocks,
	moveCorner,
	nearestBlock,
	overlap,
	positionsReliable,
	readingOrder,
	rectFromPoints
} from './blocks.ts';
import type { Bbox, Block } from './types.ts';

const block = (id: string, bbox: Bbox, extra: Partial<Block> = {}): Block => ({
	id,
	bbox,
	kind: 'speech',
	original: `o-${id}`,
	translated: `t-${id}`,
	...extra
});

const A = block('a', { x: 0.1, y: 0.1, w: 0.2, h: 0.1 });
const B = block('b', { x: 0.6, y: 0.1, w: 0.2, h: 0.1 });
const C = block('c', { x: 0.1, y: 0.6, w: 0.3, h: 0.15 });

describe('blockAt / nearestBlock', () => {
	it('findet den Block unter dem Punkt', () => {
		expect(blockAt([A, B, C], { x: 0.2, y: 0.15 })?.id).toBe('a');
		expect(blockAt([A, B, C], { x: 0.7, y: 0.15 })?.id).toBe('b');
	});

	it('Treffer mit kleinem Rand zählt noch (Tipp knapp neben dem Feld)', () => {
		expect(blockAt([A], { x: 0.305, y: 0.15 })?.id).toBe('a');
		expect(blockAt([A], { x: 0.35, y: 0.15 })).toBeUndefined();
	});

	it('bei verschachtelten Feldern gewinnt das kleinere', () => {
		const inner = block('inner', { x: 0.15, y: 0.12, w: 0.05, h: 0.05 });
		expect(blockAt([A, inner], { x: 0.17, y: 0.14 })?.id).toBe('inner');
	});

	it('ohne Treffer: undefined; nearestBlock liefert den nächsten', () => {
		expect(blockAt([A, B], { x: 0.5, y: 0.9 })).toBeUndefined();
		expect(nearestBlock([A, B, C], { x: 0.5, y: 0.9 })?.id).toBe('c');
		expect(nearestBlock([], { x: 0, y: 0 })).toBeUndefined();
	});
});

describe('mergeBlocks (Blasen sammeln sich, FR-803)', () => {
	it('fügt neue Blöcke hinzu und behält die alten', () => {
		expect(mergeBlocks([A], [B]).map((b) => b.id)).toEqual(['a', 'b']);
	});

	it('ersetzt einen Block mit gleicher Kennung', () => {
		const next = { ...A, translated: 'neu' };
		const merged = mergeBlocks([A, B], [next]);
		expect(merged.map((b) => b.translated)).toEqual(['t-b', 'neu']);
	});

	it('ersetzt einen Block mit starker Überdeckung (ganze Seite über einzelner Blase)', () => {
		const shifted = block('a2', { x: 0.11, y: 0.1, w: 0.2, h: 0.1 });
		const merged = mergeBlocks([A, B], [shifted]);
		expect(merged.map((b) => b.id)).toEqual(['b', 'a2']);
	});

	it('verdoppelt nichts, wenn dieselbe Antwort zweimal kommt', () => {
		expect(mergeBlocks(mergeBlocks([], [A, B]), [A, B])).toHaveLength(2);
	});
});

describe('blocksInRegion / readingOrder', () => {
	it('wählt Blöcke, deren Mittelpunkt im Bereich liegt', () => {
		const region = { x: 0, y: 0, w: 0.5, h: 0.3 };
		expect(blocksInRegion([A, B, C], region).map((b) => b.id)).toEqual(['a']);
	});

	it('Reihenfolge links nach rechts, Zeile für Zeile', () => {
		expect(readingOrder([C, B, A], false).map((b) => b.id)).toEqual(['a', 'b', 'c']);
	});

	it('bei Manga (rtl) in einer Zeile von rechts nach links', () => {
		expect(readingOrder([A, B, C], true).map((b) => b.id)).toEqual(['b', 'a', 'c']);
	});

	it('leicht versetzte Blöcke einer Zeile bleiben eine Zeile', () => {
		const lower = block('l', { x: 0.6, y: 0.13, w: 0.2, h: 0.1 });
		expect(readingOrder([lower, A], false).map((b) => b.id)).toEqual(['a', 'l']);
	});
});

describe('positionsReliable (Rückfall auf die Liste, FR-804)', () => {
	it('ohne Blöcke und mit normalen Blöcken: verlässlich', () => {
		expect(positionsReliable([])).toBe(true);
		expect(positionsReliable([A, B, C])).toBe(true);
	});

	it('winziger oder riesiger Block: unzuverlässig', () => {
		expect(positionsReliable([block('t', { x: 0.1, y: 0.1, w: 0.01, h: 0.01 })])).toBe(false);
		expect(positionsReliable([block('g', { x: 0, y: 0, w: 1, h: 1 })])).toBe(false);
	});

	it('Blöcke mit starker Überdeckung: unzuverlässig', () => {
		const dup = block('dup', { x: 0.11, y: 0.1, w: 0.2, h: 0.1 });
		expect(positionsReliable([A, dup])).toBe(false);
	});
});

describe('fitFontSize', () => {
	it('kurzer Text in großem Feld: große Schrift, nicht über max', () => {
		expect(fitFontSize({ width: 400, height: 300 }, 'Hi', { max: 28 })).toBe(28);
	});

	it('langer Text in kleinem Feld: kleinere Schrift', () => {
		const text = 'Das ist ein ziemlich langer Satz, der in eine kleine Blase passen muss.';
		const small = fitFontSize({ width: 120, height: 70 }, text);
		const large = fitFontSize({ width: 360, height: 210 }, text);
		expect(small).toBeLessThan(large);
	});

	it('passt nichts, gilt die Mindestgröße', () => {
		expect(fitFontSize({ width: 30, height: 20 }, 'x'.repeat(200), { min: 9 })).toBe(9);
		expect(fitFontSize({ width: 0, height: 0 }, 'x', { min: 9 })).toBe(9);
	});
});

describe('locateOnPage', () => {
	const rects = [
		{ page: 3, left: 0, top: 0, width: 200, height: 400 },
		{ page: 4, left: 200, top: 0, width: 200, height: 400 }
	];

	it('rechnet Bildschirmpunkte in Anteile der Seite um', () => {
		expect(locateOnPage(rects, 50, 100)).toEqual({ page: 3, point: { x: 0.25, y: 0.25 } });
		expect(locateOnPage(rects, 300, 300)).toEqual({ page: 4, point: { x: 0.5, y: 0.75 } });
	});

	it('Punkt außerhalb: undefined', () => {
		expect(locateOnPage(rects, 500, 100)).toBeUndefined();
		expect(locateOnPage(rects, 50, 500)).toBeUndefined();
	});

	it('berücksichtigt Zoom und Verschiebung (verschobenes, größeres Rechteck)', () => {
		const zoomed = [{ page: 0, left: -100, top: -50, width: 800, height: 1200 }];
		expect(locateOnPage(zoomed, 300, 550)).toEqual({ page: 0, point: { x: 0.5, y: 0.5 } });
	});

	it('geteilte Breitseite: sichtbare Hälfte wird auf die ganze Seite abgebildet', () => {
		const right = [{ page: 0, left: 0, top: 0, width: 100, height: 100, xStart: 0.5, xSpan: 0.5 }];
		expect(locateOnPage(right, 50, 50)?.point.x).toBeCloseTo(0.75);
		const left = [{ page: 0, left: 0, top: 0, width: 100, height: 100, xStart: 0, xSpan: 0.5 }];
		expect(locateOnPage(left, 100, 0)?.point.x).toBeCloseTo(0.5);
	});

	it('ignoriert Rechtecke ohne Größe', () => {
		expect(locateOnPage([{ page: 0, left: 0, top: 0, width: 0, height: 0 }], 0, 0)).toBeUndefined();
	});
});

describe('Rechteck aufziehen', () => {
	it('rectFromPoints ordnet die Ecken und begrenzt auf die Seite', () => {
		expect(rectFromPoints({ x: 0.6, y: 0.7 }, { x: 0.2, y: 0.1 })).toEqual({
			x: 0.2,
			y: 0.1,
			w: expect.closeTo(0.4),
			h: expect.closeTo(0.6)
		});
		const clamped = rectFromPoints({ x: -1, y: -1 }, { x: 2, y: 2 });
		expect(clamped).toEqual({ x: 0, y: 0, w: 1, h: 1 });
	});

	it('moveCorner zieht eine Ecke, die gegenüberliegende bleibt', () => {
		const box = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
		const moved = moveCorner(box, 'se', { x: 0.9, y: 0.8 });
		expect(moved.x).toBeCloseTo(0.2);
		expect(moved.y).toBeCloseTo(0.2);
		expect(moved.w).toBeCloseTo(0.7);
		expect(moved.h).toBeCloseTo(0.6);
		const nw = moveCorner(box, 'nw', { x: 0.1, y: 0.05 });
		expect(nw.x + nw.w).toBeCloseTo(0.6);
		expect(nw.y + nw.h).toBeCloseTo(0.6);
	});

	it('moveCorner lässt den Bereich nicht unter die Mindestgröße schrumpfen', () => {
		const box = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
		const moved = moveCorner(box, 'se', { x: 0.21, y: 0.21 });
		expect(moved.w).toBeGreaterThanOrEqual(MIN_REGION - 1e-9);
		expect(moved.h).toBeGreaterThanOrEqual(MIN_REGION - 1e-9);
		expect(isUsableRegion(moved)).toBe(true);
	});

	it('zu kleine Rechtecke sind nicht verwendbar', () => {
		expect(isUsableRegion({ x: 0, y: 0, w: 0.01, h: 0.5 })).toBe(false);
	});
});

describe('overlap', () => {
	it('identische Rechtecke: 1; getrennte: 0', () => {
		expect(overlap(A.bbox, A.bbox)).toBeCloseTo(1);
		expect(overlap(A.bbox, B.bbox)).toBe(0);
	});
});
