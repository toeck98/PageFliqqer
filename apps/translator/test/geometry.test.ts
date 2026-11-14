import { describe, expect, it } from 'vitest';
import {
	blockId,
	blocksInRegion,
	finalizeBlocks,
	pickPointBlock,
	selectBlocks
} from '../src/blocks.ts';
import {
	contains,
	cropRectForPoint,
	cropRectForRegion,
	distanceToBox,
	fitWithin,
	normalizeBBox,
	overlapShare,
	toCropPoint,
	toPageBBox
} from '../src/geometry.ts';
import type { Block } from '../src/schema.ts';

const page = { width: 1000, height: 1500 };

function block(id: string, x: number, y: number, w: number, h: number): Block {
	return { id, bbox: { x, y, w, h }, kind: 'speech', original: id, translated: id };
}

describe('Ausschnitt um den Tippunkt', () => {
	it('liegt mittig um den Punkt, quadratisch, 35 % der kürzeren Seite', () => {
		const rect = cropRectForPoint({ x: 0.5, y: 0.5 }, page);
		expect(rect).toEqual({ left: 325, top: 575, width: 350, height: 350 });
	});

	it('wird am Rand verschoben statt verkleinert', () => {
		expect(cropRectForPoint({ x: 0, y: 0 }, page)).toMatchObject({ left: 0, top: 0, width: 350 });
		expect(cropRectForPoint({ x: 1, y: 1 }, page)).toEqual({
			left: 650,
			top: 1150,
			width: 350,
			height: 350
		});
	});

	it('nimmt eine kleine Seite ganz', () => {
		const rect = cropRectForPoint({ x: 0.5, y: 0.5 }, { width: 20, height: 20 });
		expect(rect).toEqual({ left: 0, top: 0, width: 20, height: 20 });
	});

	it('Größe ist wählbar und begrenzt', () => {
		expect(cropRectForPoint({ x: 0.5, y: 0.5 }, page, 0.5).width).toBe(500);
		expect(cropRectForPoint({ x: 0.5, y: 0.5 }, page, 7).width).toBe(1000);
		expect(cropRectForPoint({ x: 0.5, y: 0.5 }, page, 0).width).toBe(50);
	});
});

describe('Ausschnitt eines markierten Bereichs', () => {
	it('rundet nach außen und bleibt in der Seite', () => {
		expect(cropRectForRegion({ x: 0.1005, y: 0.2, w: 0.3, h: 0.1 }, page)).toEqual({
			left: 100,
			top: 300,
			width: 301,
			height: 150
		});
		const edge = cropRectForRegion({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, page);
		expect(edge.left + edge.width).toBe(1000);
		expect(edge.top + edge.height).toBe(1500);
	});

	it('hat mindestens ein Pixel', () => {
		const rect = cropRectForRegion({ x: 1, y: 1, w: 0.1, h: 0.1 }, page);
		expect(rect.width).toBeGreaterThanOrEqual(1);
		expect(rect.height).toBeGreaterThanOrEqual(1);
	});
});

describe('Verkleinern', () => {
	it('verkleinert die längste Kante, vergrößert nie', () => {
		expect(fitWithin({ width: 3000, height: 1500 }, 1500)).toEqual({ width: 1500, height: 750 });
		expect(fitWithin({ width: 800, height: 600 }, 1500)).toEqual({ width: 800, height: 600 });
	});
});

describe('Koordinaten normieren', () => {
	it('lässt gültige Werte unverändert', () => {
		const box = normalizeBBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
		expect(box?.x).toBeCloseTo(0.1);
		expect(box?.y).toBeCloseTo(0.2);
		expect(box?.w).toBeCloseTo(0.3);
		expect(box?.h).toBeCloseTo(0.4);
	});

	it('begrenzt auf 0..1', () => {
		const box = normalizeBBox({ x: -0.1, y: 0.8, w: 0.5, h: 0.5 });
		expect(box).toBeDefined();
		expect(box?.x).toBe(0);
		expect(box?.w).toBeCloseTo(0.4);
		expect((box?.y ?? 0) + (box?.h ?? 0)).toBeCloseTo(1);
	});

	it('liest Promille (Raster 0..1000), wenn das Rechteck deutlich über 1 reicht', () => {
		const box = normalizeBBox({ x: 100, y: 200, w: 300, h: 150 });
		expect(box?.x).toBeCloseTo(0.1);
		expect(box?.w).toBeCloseTo(0.3);
	});

	it('verwirft Rechtecke ohne Fläche und unbrauchbare Zahlen', () => {
		expect(normalizeBBox({ x: 0.2, y: 0.2, w: 0, h: 0.1 })).toBeUndefined();
		expect(normalizeBBox({ x: 0.2, y: 0.2, w: -0.1, h: 0.1 })).toBeUndefined();
		expect(normalizeBBox({ x: 2000, y: 0, w: 5, h: 5 })).toBeUndefined();
		expect(normalizeBBox({ x: Number.NaN, y: 0, w: 0.1, h: 0.1 })).toBeUndefined();
	});
});

describe('Rückrechnung Ausschnitt -> ganze Seite', () => {
	const crop = { left: 200, top: 300, width: 400, height: 300 };

	it('rechnet ein Rechteck zurück', () => {
		const box = toPageBBox({ x: 0.5, y: 0.5, w: 0.25, h: 0.5 }, crop, page);
		expect(box.x).toBeCloseTo(0.4);
		expect(box.y).toBeCloseTo(0.3);
		expect(box.w).toBeCloseTo(0.1);
		expect(box.h).toBeCloseTo(0.1);
	});

	it('der ganze Ausschnitt ergibt das Rechteck des Ausschnitts auf der Seite', () => {
		const box = toPageBBox({ x: 0, y: 0, w: 1, h: 1 }, crop, page);
		expect(box).toEqual({ x: 0.2, y: 0.2, w: 0.4, h: 0.2 });
	});

	it('bei ganzer Seite ändert sich nichts', () => {
		const whole = { left: 0, top: 0, width: page.width, height: page.height };
		expect(toPageBBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, whole, page)).toEqual({
			x: 0.1,
			y: 0.2,
			w: 0.3,
			h: 0.4
		});
	});

	it('Hin- und Rückweg des Tippunkts stimmen überein', () => {
		const point = { x: 0.4, y: 0.3 };
		const local = toCropPoint(point, crop, page);
		expect(local.x).toBeCloseTo(0.5);
		expect(local.y).toBeCloseTo(0.5);
		const back = toPageBBox({ x: local.x, y: local.y, w: 0, h: 0 }, crop, page);
		expect(back.x).toBeCloseTo(point.x);
		expect(back.y).toBeCloseTo(point.y);
	});
});

describe('Abstände und Überdeckung', () => {
	const box = { x: 0.2, y: 0.2, w: 0.2, h: 0.2 };

	it('enthalten und Abstand', () => {
		expect(contains(box, { x: 0.3, y: 0.3 })).toBe(true);
		expect(contains(box, { x: 0.5, y: 0.3 })).toBe(false);
		expect(distanceToBox(box, { x: 0.3, y: 0.3 })).toBe(0);
		expect(distanceToBox(box, { x: 0.7, y: 0.3 })).toBeCloseTo(0.3);
		expect(distanceToBox(box, { x: 0.7, y: 0.8 })).toBeCloseTo(Math.hypot(0.3, 0.4));
	});

	it('Anteil der Überdeckung', () => {
		expect(overlapShare(box, { x: 0, y: 0, w: 1, h: 1 })).toBe(1);
		expect(overlapShare(box, { x: 0.3, y: 0, w: 1, h: 1 })).toBeCloseTo(0.5);
		expect(overlapShare(box, { x: 0.6, y: 0, w: 0.2, h: 1 })).toBe(0);
	});
});

describe('Block am Tippunkt', () => {
	const blocks = [block('a', 0.1, 0.1, 0.2, 0.1), block('b', 0.6, 0.6, 0.2, 0.1)];

	it('nimmt den Block, der den Punkt enthält', () => {
		expect(pickPointBlock(blocks, { x: 0.2, y: 0.15 })?.id).toBe('a');
		expect(pickPointBlock(blocks, { x: 0.7, y: 0.65 })?.id).toBe('b');
	});

	it('sonst den nächstgelegenen', () => {
		expect(pickPointBlock(blocks, { x: 0.5, y: 0.5 })?.id).toBe('b');
		expect(pickPointBlock(blocks, { x: 0.05, y: 0.05 })?.id).toBe('a');
	});

	it('bei mehreren enthaltenden Blöcken den kleinsten', () => {
		const nested = [block('groß', 0, 0, 1, 1), block('klein', 0.4, 0.4, 0.1, 0.1)];
		expect(pickPointBlock(nested, { x: 0.45, y: 0.45 })?.id).toBe('klein');
	});

	it('ohne Blöcke: nichts', () => {
		expect(pickPointBlock([], { x: 0.5, y: 0.5 })).toBeUndefined();
		expect(selectBlocks('point', [], { point: { x: 0.5, y: 0.5 } })).toEqual([]);
	});

	it('selectBlocks: point genau einer, region gefiltert, page alle', () => {
		expect(selectBlocks('point', blocks, { point: { x: 0.2, y: 0.15 } })).toHaveLength(1);
		expect(selectBlocks('page', blocks, {})).toHaveLength(2);
		expect(
			selectBlocks('region', blocks, { region: { x: 0, y: 0, w: 0.5, h: 0.5 } }).map((b) => b.id)
		).toEqual(['a']);
	});
});

describe('Blöcke in einer Region', () => {
	it('verlangt mindestens die Hälfte der Blockfläche im Bereich', () => {
		const blocks = [
			block('drin', 0.1, 0.1, 0.2, 0.2),
			block('halb', 0.4, 0.1, 0.2, 0.2),
			block('draußen', 0.8, 0.8, 0.1, 0.1)
		];
		const region = { x: 0, y: 0, w: 0.5, h: 0.5 };
		expect(blocksInRegion(blocks, region).map((b) => b.id)).toEqual(['drin', 'halb']);
		expect(blocksInRegion(blocks, { x: 0, y: 0, w: 0.45, h: 0.5 }).map((b) => b.id)).toEqual([
			'drin'
		]);
	});
});

describe('Blöcke abschließen', () => {
	it('rechnet um, vergibt Kennungen und fasst Doppelte zusammen', () => {
		const crop = { left: 0, top: 0, width: 500, height: 750 };
		const model = {
			bbox: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 },
			kind: 'speech' as const,
			original: 'A',
			translated: 'B',
			confidence: 0.5
		};
		const blocks = finalizeBlocks(
			[model, { ...model }, { ...model, bbox: { x: 0, y: 0, w: 0, h: 0 }, original: 'leer' }],
			crop,
			page
		);
		expect(blocks).toHaveLength(1);
		expect(blocks[0]?.bbox.x).toBeCloseTo(0.1);
		expect(blocks[0]?.confidence).toBe(0.5);
		expect(blocks[0]?.id).toBe(blockId(blocks[0]?.bbox ?? model.bbox, 'A'));
	});

	it('Kennung ist stabil gegenüber Rundungsrauschen, aber nicht gegenüber anderem Text', () => {
		const a = blockId({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, 'Text');
		expect(blockId({ x: 0.10001, y: 0.2, w: 0.3, h: 0.4 }, 'Text')).toBe(a);
		expect(blockId({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, 'Anderer')).not.toBe(a);
	});
});
