// Reine Geometrie und Bestandsführung der Übersetzungsblöcke (T-704, T-705).
//
// Koordinaten sind Anteile der ganzen Seite (0..1, Ursprung links oben), wie der Dienst sie liefert.
// Nichts hier berührt das DOM oder das Netz; alles ist mit Zahlen testbar.

import type { Bbox, Block, PagePoint } from './types.ts';

// ---- Rechtecke ---------------------------------------------------------------------------------

export const area = (box: Bbox): number => box.w * box.h;

export function intersection(a: Bbox, b: Bbox): number {
	const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
	const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
	return w > 0 && h > 0 ? w * h : 0;
}

/** Überdeckung zweier Rechtecke (0..1): Schnittfläche durch Vereinigungsfläche. */
export function overlap(a: Bbox, b: Bbox): number {
	const shared = intersection(a, b);
	const union = area(a) + area(b) - shared;
	return union > 0 ? shared / union : 0;
}

export function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max);
}

/** Liegt der Punkt im Rechteck (mit Rand `margin`, in Anteilen der Seite)? */
export function contains(box: Bbox, point: PagePoint, margin = 0): boolean {
	return (
		point.x >= box.x - margin &&
		point.x <= box.x + box.w + margin &&
		point.y >= box.y - margin &&
		point.y <= box.y + box.h + margin
	);
}

function distanceToBox(box: Bbox, point: PagePoint): number {
	const dx = Math.max(box.x - point.x, 0, point.x - (box.x + box.w));
	const dy = Math.max(box.y - point.y, 0, point.y - (box.y + box.h));
	return Math.hypot(dx, dy);
}

/** Rand um ein Feld, innerhalb dessen ein Tipp noch als "auf dem Feld" zählt. */
export const HIT_MARGIN = 0.01;

/**
 * Der Block unter dem Punkt. Liegen mehrere übereinander (verschachtelte Felder), gewinnt der kleinste.
 * Ohne Treffer: undefined (ein Tipp daneben ist eine neue Anfrage, kein Umschalten).
 */
export function blockAt(
	blocks: readonly Block[],
	point: PagePoint,
	margin = HIT_MARGIN
): Block | undefined {
	let best: Block | undefined;
	for (const block of blocks) {
		if (!contains(block.bbox, point, margin)) continue;
		if (!best || area(block.bbox) < area(best.bbox)) best = block;
	}
	return best;
}

/** Der dem Punkt nächste Block (Abstand zum Rechteck), für die Zuordnung eines Tipps zu einer Blase. */
export function nearestBlock(blocks: readonly Block[], point: PagePoint): Block | undefined {
	let best: Block | undefined;
	let bestDistance = Infinity;
	for (const block of blocks) {
		const distance = distanceToBox(block.bbox, point);
		if (distance < bestDistance) {
			best = block;
			bestDistance = distance;
		}
	}
	return best;
}

// ---- Bestand -----------------------------------------------------------------------------------

/** Ab dieser Überdeckung gelten zwei Blöcke als dieselbe Blase (der neuere ersetzt den älteren). */
export const SAME_BLOCK_OVERLAP = 0.5;

/**
 * Fügt neue Blöcke in den Bestand ein. Ein neuer Block ersetzt einen alten mit derselben Kennung oder
 * deutlicher Überdeckung; alles andere bleibt. So sammeln sich einzeln übersetzte Blasen einer Seite (FR-803),
 * und eine ganze Seite überschreibt vorhandene Blasen, statt sie zu verdoppeln.
 */
export function mergeBlocks(existing: readonly Block[], incoming: readonly Block[]): Block[] {
	const kept = existing.filter(
		(old) =>
			!incoming.some(
				(next) => next.id === old.id || overlap(next.bbox, old.bbox) >= SAME_BLOCK_OVERLAP
			)
	);
	// Innerhalb der neuen Blöcke zählt die Kennung einmal.
	const unique = new Map<string, Block>();
	for (const block of incoming) unique.set(block.id, block);
	return [...kept, ...unique.values()];
}

/** Blöcke im Rechteck (Mittelpunkt innerhalb), für "Bereich markieren". */
export function blocksInRegion(blocks: readonly Block[], region: Bbox): Block[] {
	return blocks.filter((block) =>
		contains(region, {
			x: block.bbox.x + block.bbox.w / 2,
			y: block.bbox.y + block.bbox.h / 2
		})
	);
}

/**
 * Lesereihenfolge: Zeilen von oben nach unten, innerhalb einer Zeile von links nach rechts, bei Manga
 * (`rtl`) von rechts nach links. Blöcke, deren Mittelpunkte in der Höhe nahe beieinander liegen, bilden eine Zeile.
 */
export function readingOrder(blocks: readonly Block[], rtl: boolean): Block[] {
	const centerY = (b: Block): number => b.bbox.y + b.bbox.h / 2;
	const centerX = (b: Block): number => b.bbox.x + b.bbox.w / 2;
	const sorted = [...blocks].sort((a, b) => centerY(a) - centerY(b));
	const rows: Block[][] = [];
	const tolerance = 0.06;
	for (const block of sorted) {
		const row = rows.at(-1);
		const first = row?.[0];
		if (row && first && Math.abs(centerY(block) - centerY(first)) <= tolerance) row.push(block);
		else rows.push([block]);
	}
	return rows.flatMap((row) =>
		row.sort((a, b) => (rtl ? centerX(b) - centerX(a) : centerX(a) - centerX(b)))
	);
}

/** Kleinste und größte plausible Fläche eines Textblocks (Anteil der Seite). */
const MIN_AREA = 0.0004;
const MAX_AREA = 0.8;
/** Ab dieser Überdeckung zweier verschiedener Blöcke gelten die Positionen als unzuverlässig. */
const CONFLICT_OVERLAP = 0.5;

/**
 * Sind die Positionen verlässlich genug für das Overlay (FR-804)? Wenn nicht, zeigt die App die Liste.
 * Unzuverlässig sind: ein Block mit unbrauchbarer Fläche (winzig oder fast die ganze Seite) oder zwei
 * Blöcke, die sich stark überdecken. Ohne Blöcke gibt es nichts zu bewerten (zuverlässig).
 */
export function positionsReliable(blocks: readonly Block[]): boolean {
	for (const block of blocks) {
		const a = area(block.bbox);
		if (!(a >= MIN_AREA && a <= MAX_AREA)) return false;
	}
	for (let i = 0; i < blocks.length; i++) {
		for (let j = i + 1; j < blocks.length; j++) {
			const a = blocks[i];
			const b = blocks[j];
			if (a && b && overlap(a.bbox, b.bbox) > CONFLICT_OVERLAP) return false;
		}
	}
	return true;
}

// ---- Schriftgröße ------------------------------------------------------------------------------

export interface FontFit {
	/** Kleinste und größte Schriftgröße in Pixeln. */
	min?: number;
	max?: number;
	/** Mittlere Zeichenbreite im Verhältnis zur Schriftgröße (Antiqua und Comic-Schriften: etwa 0,5 bis 0,6). */
	charWidth?: number;
	lineHeight?: number;
	/** Innenabstand des Feldes in Pixeln, je Seite. */
	padding?: number;
}

/**
 * Größte Schriftgröße, bei der der Text voraussichtlich in das Feld (Pixel) passt. Schätzung ohne Messen
 * des DOM: Zeilenumbruch nach mittlerer Zeichenbreite, Wörter über einen Zuschlag. Passt der Text auch bei
 * der Mindestgröße nicht, gilt die Mindestgröße (das Feld scrollt dann).
 */
export function fitFontSize(
	box: { width: number; height: number },
	text: string,
	options: FontFit = {}
): number {
	const { min = 9, max = 28, charWidth = 0.55, lineHeight = 1.2, padding = 3 } = options;
	const width = box.width - 2 * padding;
	const height = box.height - 2 * padding;
	const length = Math.max(1, [...text.trim()].length);
	if (width <= 0 || height <= 0) return min;
	for (let size = Math.floor(max); size > min; size--) {
		const perLine = Math.max(1, Math.floor(width / (size * charWidth)));
		// 10 % Zuschlag für Umbrüche an Wortgrenzen.
		const lines = Math.ceil((length * 1.1) / perLine);
		if (lines * size * lineHeight <= height) return size;
	}
	return min;
}

// ---- Zuordnung Bildschirm → Seite --------------------------------------------------------------

export interface PageRect {
	page: number;
	/** Bildschirmkoordinaten (getBoundingClientRect, enthält Zoom und Verschiebung). */
	left: number;
	top: number;
	width: number;
	height: number;
	/**
	 * Wird nur ein Teil der Seite gezeigt (geteilte Breitseite): Anteil der Seitenbreite, bei dem der
	 * sichtbare Teil beginnt, und seine Breite. Ohne Angabe: ganze Seite.
	 */
	xStart?: number;
	xSpan?: number;
}

/** Wo auf welcher Seite liegt ein Bildschirmpunkt? undefined, wenn er auf keiner Seite liegt. */
export function locateOnPage(
	rects: readonly PageRect[],
	clientX: number,
	clientY: number
): { page: number; point: PagePoint } | undefined {
	for (const rect of rects) {
		if (rect.width <= 0 || rect.height <= 0) continue;
		const nx = (clientX - rect.left) / rect.width;
		const ny = (clientY - rect.top) / rect.height;
		if (nx < 0 || nx > 1 || ny < 0 || ny > 1) continue;
		const start = rect.xStart ?? 0;
		const span = rect.xSpan ?? 1;
		return { page: rect.page, point: { x: clamp(start + nx * span, 0, 1), y: ny } };
	}
	return undefined;
}

// ---- Rechteck aufziehen ------------------------------------------------------------------------

/** Kleinste Kantenlänge eines markierten Bereichs (Anteil der Seite). */
export const MIN_REGION = 0.04;

/** Rechteck aus zwei beliebigen Eckpunkten, auf die Seite begrenzt. */
export function rectFromPoints(a: PagePoint, b: PagePoint): Bbox {
	const x1 = clamp(Math.min(a.x, b.x), 0, 1);
	const y1 = clamp(Math.min(a.y, b.y), 0, 1);
	const x2 = clamp(Math.max(a.x, b.x), 0, 1);
	const y2 = clamp(Math.max(a.y, b.y), 0, 1);
	return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** Zieht eine Ecke auf `point`; die gegenüberliegende bleibt stehen. Kleiner als MIN_REGION wird nicht. */
export function moveCorner(box: Bbox, corner: Corner, point: PagePoint): Bbox {
	const fixedX = corner === 'nw' || corner === 'sw' ? box.x + box.w : box.x;
	const fixedY = corner === 'nw' || corner === 'ne' ? box.y + box.h : box.y;
	const next = rectFromPoints({ x: fixedX, y: fixedY }, point);
	if (next.w < MIN_REGION || next.h < MIN_REGION) {
		// Zu klein: Größe auf das Minimum, Lage am festen Eckpunkt ausgerichtet.
		const w = Math.max(next.w, MIN_REGION);
		const h = Math.max(next.h, MIN_REGION);
		const x = point.x < fixedX ? Math.max(0, fixedX - w) : Math.min(fixedX, 1 - w);
		const y = point.y < fixedY ? Math.max(0, fixedY - h) : Math.min(fixedY, 1 - h);
		return { x, y, w, h };
	}
	return next;
}

export const isUsableRegion = (box: Bbox): boolean => box.w >= MIN_REGION && box.h >= MIN_REGION;
