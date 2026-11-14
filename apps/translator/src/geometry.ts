// Koordinatenmathematik des Dienstes (T-703): reine Funktionen ohne Bildzugriff.
//
// Zwei Koordinatensysteme:
//  - Seite: Pixel des Originalbilds von Kavita bzw. Bruchteile (0..1) davon.
//  - Ausschnitt: das Bild, das das Modell sieht (Zuschnitt, ggf. verkleinert). Die Koordinaten des Modells
//    sind Bruchteile des Ausschnitts; `toPageBBox` rechnet sie auf die ganze Seite zurück.

import type { BBox } from './schema.ts';

export interface PixelRect {
	left: number;
	top: number;
	width: number;
	height: number;
}

export interface Size {
	width: number;
	height: number;
}

export interface Point {
	x: number;
	y: number;
}

/**
 * Seitenlänge des quadratischen Ausschnitts um den Tippunkt als Bruchteil der kürzeren Seite.
 * ANNAHME, ungemessen: Der Spike T-701 soll drei Größen vergleichen (docs/spikes/T-701-uebersetzung.md).
 */
export const DEFAULT_POINT_CROP = 0.35;

/** Kleinste Kantenlänge eines Ausschnitts in Pixeln; kleiner lässt sich kein Text erkennen. */
export const MIN_CROP_PX = 32;

/** Toleranz gegen Rundungsrauschen bei Bruchteilen (0,2 + 0,1 ergibt nicht genau 0,3). */
const EPS = 1e-6;

export function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max);
}

/** Quadratischer Ausschnitt um den Punkt (Bruchteile der Seite), an den Seitenrand geschoben statt gekürzt. */
export function cropRectForPoint(
	point: Point,
	page: Size,
	fraction = DEFAULT_POINT_CROP
): PixelRect {
	const side = Math.round(clamp(fraction, 0.05, 1) * Math.min(page.width, page.height));
	const width = Math.min(Math.max(side, MIN_CROP_PX), page.width);
	const height = Math.min(Math.max(side, MIN_CROP_PX), page.height);
	const left = clamp(Math.round(point.x * page.width - width / 2), 0, page.width - width);
	const top = clamp(Math.round(point.y * page.height - height / 2), 0, page.height - height);
	return { left, top, width, height };
}

/** Pixelbereich eines markierten Rechtecks (Bruchteile der Seite), auf die Seite begrenzt. */
export function cropRectForRegion(region: BBox, page: Size): PixelRect {
	const left = clamp(Math.floor(region.x * page.width + EPS), 0, page.width - 1);
	const top = clamp(Math.floor(region.y * page.height + EPS), 0, page.height - 1);
	const right = clamp(Math.ceil((region.x + region.w) * page.width - EPS), left + 1, page.width);
	const bottom = clamp(Math.ceil((region.y + region.h) * page.height - EPS), top + 1, page.height);
	return { left, top, width: right - left, height: bottom - top };
}

/** Der Ausschnitt, der die ganze Seite umfasst. */
export function wholePage(page: Size): PixelRect {
	return { left: 0, top: 0, width: page.width, height: page.height };
}

/** Größe nach dem Verkleinern auf höchstens `maxEdge` Pixel Kantenlänge (nie vergrößern). */
export function fitWithin(size: Size, maxEdge: number): Size {
	const longest = Math.max(size.width, size.height);
	if (longest <= maxEdge) return { ...size };
	const scale = maxEdge / longest;
	return {
		width: Math.max(1, Math.round(size.width * scale)),
		height: Math.max(1, Math.round(size.height * scale))
	};
}

/**
 * Bringt ein Rechteck des Modells nach 0..1 und begrenzt es auf das Bild. Gibt undefined zurück, wenn
 * danach keine Fläche bleibt oder die Werte unbrauchbar sind.
 *
 * ANNAHME, ungemessen: Manche Modelle (z. B. Qwen-VL) liefern Koordinaten auf einem Raster von 0..1000
 * statt 0..1. Reicht ein Rechteck deutlich über 1 hinaus, aber nicht über 1000, wird es als Promille
 * gelesen. Wie oft das zutrifft, klärt T-701.
 */
export function normalizeBBox(raw: BBox): BBox | undefined {
	const { x, y, w, h } = raw;
	if (![x, y, w, h].every(Number.isFinite)) return undefined;
	let box = { x, y, w, h };
	const reach = Math.max(x + w, y + h);
	if (reach > 1.05 && reach <= 1000 && Math.max(x, y, w, h) > 1) {
		box = { x: x / 1000, y: y / 1000, w: w / 1000, h: h / 1000 };
	}
	if (box.w <= 0 || box.h <= 0) return undefined;
	const left = clamp(box.x, 0, 1);
	const top = clamp(box.y, 0, 1);
	const right = clamp(box.x + box.w, 0, 1);
	const bottom = clamp(box.y + box.h, 0, 1);
	if (right - left <= 0.001 || bottom - top <= 0.001) return undefined;
	return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Rechnet ein Rechteck im Ausschnitt (Bruchteile des Ausschnitts) auf die ganze Seite um (Bruchteile). */
export function toPageBBox(bbox: BBox, crop: PixelRect, page: Size): BBox {
	return {
		x: (crop.left + bbox.x * crop.width) / page.width,
		y: (crop.top + bbox.y * crop.height) / page.height,
		w: (bbox.w * crop.width) / page.width,
		h: (bbox.h * crop.height) / page.height
	};
}

/** Rechnet einen Punkt der Seite (Bruchteile) in den Ausschnitt um (Bruchteile des Ausschnitts). */
export function toCropPoint(point: Point, crop: PixelRect, page: Size): Point {
	return {
		x: clamp((point.x * page.width - crop.left) / crop.width, 0, 1),
		y: clamp((point.y * page.height - crop.top) / crop.height, 0, 1)
	};
}

export function contains(box: BBox, point: Point): boolean {
	return (
		point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h
	);
}

/** Abstand des Punkts zum Rechteck; 0, wenn er darin liegt. */
export function distanceToBox(box: BBox, point: Point): number {
	const dx = Math.max(box.x - point.x, 0, point.x - (box.x + box.w));
	const dy = Math.max(box.y - point.y, 0, point.y - (box.y + box.h));
	return Math.hypot(dx, dy);
}

/** Anteil der Fläche von `box`, der im Bereich `area` liegt (0..1). */
export function overlapShare(box: BBox, area: BBox): number {
	const w = Math.min(box.x + box.w, area.x + area.w) - Math.max(box.x, area.x);
	const h = Math.min(box.y + box.h, area.y + area.h) - Math.max(box.y, area.y);
	if (w <= 0 || h <= 0) return 0;
	return (w * h) / (box.w * box.h);
}
