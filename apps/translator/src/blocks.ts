// Aus den Blöcken des Modells werden die Blöcke der Antwort (T-703): Koordinaten normieren und auf die
// ganze Seite umrechnen, stabile Kennungen vergeben, je nach Betriebsart auswählen.

import { createHash } from 'node:crypto';
import {
	contains,
	distanceToBox,
	normalizeBBox,
	overlapShare,
	toPageBBox,
	type PixelRect,
	type Point,
	type Size
} from './geometry.ts';
import type { BBox, Block, Mode, ModelBlock } from './schema.ts';

/** Anteil eines Blocks, der im markierten Bereich liegen muss, damit er zur Region zählt. */
export const REGION_MIN_OVERLAP = 0.5;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Stabile Kennung: gleicher Text an gleicher Stelle ergibt dieselbe Kennung (auf 0,1 % gerundet). */
export function blockId(bbox: BBox, original: string): string {
	const text = `${round3(bbox.x)}|${round3(bbox.y)}|${round3(bbox.w)}|${round3(bbox.h)}|${original}`;
	return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/**
 * Wandelt Modellblöcke (Koordinaten im Ausschnitt) in Antwortblöcke (Koordinaten auf der ganzen Seite).
 * Blöcke ohne brauchbares Rechteck entfallen. Doppelte Kennungen werden zusammengefasst.
 */
export function finalizeBlocks(models: ModelBlock[], crop: PixelRect, page: Size): Block[] {
	const seen = new Set<string>();
	const blocks: Block[] = [];
	for (const model of models) {
		const local = normalizeBBox(model.bbox);
		if (!local) continue;
		const bbox = toPageBBox(local, crop, page);
		const id = blockId(bbox, model.original);
		if (seen.has(id)) continue;
		seen.add(id);
		const block: Block = {
			id,
			bbox,
			kind: model.kind,
			original: model.original,
			translated: model.translated
		};
		if (model.confidence !== undefined) block.confidence = model.confidence;
		blocks.push(block);
	}
	return blocks;
}

/** Der Block, der den Punkt enthält (bei mehreren: der kleinste), sonst der nächstgelegene. */
export function pickPointBlock(blocks: Block[], point: Point): Block | undefined {
	let best: Block | undefined;
	let bestDistance = Infinity;
	let bestArea = Infinity;
	for (const block of blocks) {
		const distance = contains(block.bbox, point) ? 0 : distanceToBox(block.bbox, point);
		const area = block.bbox.w * block.bbox.h;
		if (distance < bestDistance || (distance === bestDistance && area < bestArea)) {
			best = block;
			bestDistance = distance;
			bestArea = area;
		}
	}
	return best;
}

/** Blöcke, die zu mindestens der Hälfte im Bereich liegen. */
export function blocksInRegion(blocks: Block[], region: BBox): Block[] {
	// Toleranz gegen Rundungsrauschen: genau die Hälfte im Bereich zählt noch dazu.
	return blocks.filter((block) => overlapShare(block.bbox, region) >= REGION_MIN_OVERLAP - 1e-9);
}

/** Wählt je Betriebsart aus: point genau einen Block (oder keinen), region die im Bereich, page alle. */
export function selectBlocks(
	mode: Mode,
	blocks: Block[],
	target: { point?: Point; region?: BBox }
): Block[] {
	if (mode === 'point' && target.point) {
		const picked = pickPointBlock(blocks, target.point);
		return picked ? [picked] : [];
	}
	if (mode === 'region' && target.region) return blocksInRegion(blocks, target.region);
	return blocks;
}
