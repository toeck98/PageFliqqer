// Geometrie des Blätter-Viewers (T-204): Anpassungsmodi, Zoom um einen Punkt, Verschieben, Ränder.
// Reine Funktionen. Der Inhalt liegt links oben im Anzeigebereich und wird nur per
// transform: translate(x, y) scale(scale) (Ursprung links oben) bewegt und zentriert.

import type { Edges } from './gestures.ts';
import type { FitMode } from './prefs.ts';

export interface Size {
	width: number;
	height: number;
}

export interface Transform {
	scale: number;
	x: number;
	y: number;
}

/** Seitenverhältnis (Breite/Höhe), das gilt, solange die Maße einer Seite unbekannt sind. */
export const FALLBACK_RATIO = 2 / 3;

/** Größe einer Seite im Anzeigebereich `area` (der Anteil dieser Seite) nach Anpassungsmodus. */
export function fitSize(natural: Size, area: Size, fit: FitMode): Size {
	if (natural.width <= 0 || natural.height <= 0 || area.width <= 0 || area.height <= 0) {
		return { width: 0, height: 0 };
	}
	if (fit === 'original') return { ...natural };
	const byWidth = area.width / natural.width;
	const byHeight = area.height / natural.height;
	const factor =
		fit === 'width' ? byWidth : fit === 'height' ? byHeight : Math.min(byWidth, byHeight);
	return { width: natural.width * factor, height: natural.height * factor };
}

/** Maße einer Seite aus bekannten Werten; fehlen sie, gilt das Ersatzverhältnis bei Einheitshöhe 1000. */
export function naturalOf(known: Size | undefined): Size {
	return known && known.width > 0 && known.height > 0
		? known
		: { width: 1000 * FALLBACK_RATIO, height: 1000 };
}

/** Zentriert eine Achse, wenn der Inhalt kleiner ist; sonst hält sie den Inhalt im Anzeigebereich. */
function clampAxis(offset: number, content: number, viewport: number): number {
	if (content <= viewport) return (viewport - content) / 2;
	return Math.min(0, Math.max(viewport - content, offset));
}

/** Begrenzt die Verschiebung so, dass kein leerer Rand neben dem Inhalt entsteht. */
export function clampTransform(t: Transform, content: Size, viewport: Size): Transform {
	return {
		scale: t.scale,
		x: clampAxis(t.x, content.width * t.scale, viewport.width),
		y: clampAxis(t.y, content.height * t.scale, viewport.height)
	};
}

/** Ausgangslage bei Zoom 1: zentriert, bei überstehendem Inhalt am Anfang (links oben). */
export function initialTransform(content: Size, viewport: Size, rtl = false): Transform {
	// Bei rechts nach links beginnt ein überstehender Inhalt rechts.
	const x = rtl ? viewport.width - content.width : 0;
	return clampTransform({ scale: 1, x, y: 0 }, content, viewport);
}

/** Zoomt auf `scale` und hält den Punkt (px, py) des Anzeigebereichs an seiner Stelle im Inhalt. */
export function zoomAt(
	t: Transform,
	scale: number,
	px: number,
	py: number,
	content: Size,
	viewport: Size,
	maxScale: number
): Transform {
	const next = Math.min(Math.max(scale, 1), maxScale);
	const contentX = (px - t.x) / t.scale;
	const contentY = (py - t.y) / t.scale;
	return clampTransform(
		{ scale: next, x: px - contentX * next, y: py - contentY * next },
		content,
		viewport
	);
}

export function panBy(
	t: Transform,
	dx: number,
	dy: number,
	content: Size,
	viewport: Size
): Transform {
	return clampTransform({ scale: t.scale, x: t.x + dx, y: t.y + dy }, content, viewport);
}

/**
 * Welche Ränder des Inhalts am Rand des Anzeigebereichs anliegen (Weiterreichen an die Gestenschicht).
 * Ein Inhalt, der in einer Achse hineinpasst, liegt dort an beiden Rändern an.
 */
export function edgesOf(t: Transform, content: Size, viewport: Size, tolerance = 1): Edges {
	const w = content.width * t.scale;
	const h = content.height * t.scale;
	return {
		left: w <= viewport.width || t.x >= -tolerance,
		right: w <= viewport.width || t.x <= viewport.width - w + tolerance,
		top: h <= viewport.height || t.y >= -tolerance,
		bottom: h <= viewport.height || t.y <= viewport.height - h + tolerance
	};
}

/** Steht der Inhalt bei Zoom 1 über den Anzeigebereich hinaus? */
export function overflows(content: Size, viewport: Size, tolerance = 1): boolean {
	return content.width > viewport.width + tolerance || content.height > viewport.height + tolerance;
}
