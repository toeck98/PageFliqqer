import { describe, expect, it } from 'vitest';
import {
	clampTransform,
	edgesOf,
	fitSize,
	initialTransform,
	naturalOf,
	overflows,
	panBy,
	zoomAt
} from './view-math.ts';

const viewport = { width: 1000, height: 800 };
const page = { width: 1000, height: 2000 }; // Hochformat

describe('fitSize', () => {
	it('contain: ganz sichtbar', () => {
		expect(fitSize(page, viewport, 'contain')).toEqual({ width: 400, height: 800 });
	});
	it('height: passt in die Höhe', () => {
		expect(fitSize(page, viewport, 'height')).toEqual({ width: 400, height: 800 });
		expect(fitSize({ width: 2000, height: 1000 }, viewport, 'height')).toEqual({
			width: 1600,
			height: 800
		});
	});
	it('width: passt in die Breite und kann überstehen', () => {
		expect(fitSize(page, viewport, 'width')).toEqual({ width: 1000, height: 2000 });
	});
	it('original: unverändert', () => {
		expect(fitSize(page, viewport, 'original')).toEqual(page);
	});
	it('liefert bei ungültigen Maßen 0 statt NaN', () => {
		expect(fitSize({ width: 0, height: 10 }, viewport, 'contain')).toEqual({ width: 0, height: 0 });
		expect(fitSize(page, { width: 0, height: 0 }, 'contain')).toEqual({ width: 0, height: 0 });
	});
	it('nimmt bei unbekannten Maßen das Ersatzverhältnis', () => {
		const n = naturalOf(undefined);
		expect(n.width / n.height).toBeCloseTo(2 / 3);
		expect(naturalOf({ width: 10, height: 20 })).toEqual({ width: 10, height: 20 });
		expect(naturalOf({ width: 0, height: 20 }).height).toBe(1000);
	});
});

describe('Verschiebung und Zentrierung', () => {
	const content = { width: 400, height: 800 };

	it('zentriert kleineren Inhalt bei Zoom 1', () => {
		expect(initialTransform(content, viewport)).toEqual({ scale: 1, x: 300, y: 0 });
	});

	it('begrenzt gezoomten Inhalt auf seine Ränder', () => {
		const zoomed = clampTransform({ scale: 4, x: 500, y: -9999 }, content, viewport);
		// Inhalt 1600 x 3200: x in [-600, 0], y in [-2400, 0]
		expect(zoomed).toEqual({ scale: 4, x: 0, y: -2400 });
		expect(panBy({ scale: 4, x: 0, y: 0 }, -5000, 0, content, viewport).x).toBe(-600);
	});

	it('beginnt überstehenden Inhalt links (ltr) oder rechts (rtl)', () => {
		const wide = { width: 2000, height: 800 };
		expect(initialTransform(wide, viewport, false).x).toBe(0);
		expect(initialTransform(wide, viewport, true).x).toBe(-1000);
	});
});

describe('zoomAt', () => {
	const content = { width: 400, height: 800 };
	const start = initialTransform(content, viewport);

	it('hält den Fixpunkt an seiner Stelle', () => {
		// Punkt (500, 400) liegt im Inhalt bei (200, 400)
		const t = zoomAt(start, 2, 500, 400, content, viewport, 5);
		expect(t.scale).toBe(2);
		expect((500 - t.x) / t.scale).toBeCloseTo(200);
		expect((400 - t.y) / t.scale).toBeCloseTo(400);
	});

	it('begrenzt auf 1 bis maxScale und kehrt bei 1 in die Mitte zurück', () => {
		expect(zoomAt(start, 99, 500, 400, content, viewport, 5).scale).toBe(5);
		const back = zoomAt(
			zoomAt(start, 3, 700, 300, content, viewport, 5),
			1,
			500,
			400,
			content,
			viewport,
			5
		);
		expect(back).toEqual(start);
	});

	it('hält beim Zoomen an einem Rand den Inhalt im Anzeigebereich', () => {
		const t = zoomAt(start, 4, 300, 0, content, viewport, 5); // links oben, im Leerraum links
		expect(t.x).toBeLessThanOrEqual(0);
		expect(t.y).toBeLessThanOrEqual(0);
	});
});

describe('edgesOf und overflows', () => {
	const content = { width: 400, height: 800 };

	it('ohne Zoom liegt ein passender Inhalt an allen Rändern an', () => {
		expect(edgesOf(initialTransform(content, viewport), content, viewport)).toEqual({
			left: true,
			right: true,
			top: true,
			bottom: true
		});
	});

	it('meldet im Zoom nur die tatsächlich erreichten Ränder', () => {
		const zoomed = { scale: 4, x: 0, y: 0 };
		expect(edgesOf(zoomed, content, viewport)).toEqual({
			left: true,
			right: false,
			top: true,
			bottom: false
		});
		expect(edgesOf({ scale: 4, x: -600, y: -2400 }, content, viewport)).toEqual({
			left: false,
			right: true,
			top: false,
			bottom: true
		});
	});

	it('erkennt überstehenden Inhalt', () => {
		expect(overflows(content, viewport)).toBe(false);
		expect(overflows({ width: 1000, height: 2000 }, viewport)).toBe(true);
		expect(overflows({ width: 1000.5, height: 800 }, viewport)).toBe(false);
	});
});
