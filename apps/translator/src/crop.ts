// Bildvorbereitung mit sharp (T-703): Seitengröße lesen, Ausschnitt schneiden, verkleinern, als JPEG kodieren.
// Die Mathematik steht in geometry.ts; hier ist nur der Bildzugriff.

import sharp from 'sharp';
import { errors } from './errors.ts';
import {
	cropRectForPoint,
	cropRectForRegion,
	fitWithin,
	wholePage,
	type PixelRect,
	type Size
} from './geometry.ts';
import type { PageRequest } from './schema.ts';
import type { ProviderImage } from './providers/types.ts';

/**
 * Längste Kante des Bilds, das an das Modell geht. ANNAHME, ungemessen: Viele Modelle verkleinern
 * ohnehin auf etwa diese Größe; mehr Pixel kosten Zeit und Geld ohne bessere Erkennung (T-701 prüft das).
 */
export const MODEL_MAX_EDGE = 1568;

/** Größte Pixelzahl, die sharp dekodiert (Schutz vor Dekompressionsbomben); Kavita-Seiten liegen weit darunter. */
const INPUT_PIXEL_LIMIT = 80_000_000;

export async function readPageSize(bytes: Buffer): Promise<Size> {
	try {
		const meta = await sharp(bytes, { limitInputPixels: INPUT_PIXEL_LIMIT }).metadata();
		// EXIF-Ausrichtung 5..8 vertauscht Breite und Höhe.
		const swap = (meta.orientation ?? 1) >= 5;
		const width = swap ? meta.height : meta.width;
		const height = swap ? meta.width : meta.height;
		if (!width || !height) throw errors.imageUnreadable();
		return { width, height };
	} catch (error) {
		if (error instanceof Error && error.name === 'HttpError') throw error;
		throw errors.imageUnreadable();
	}
}

/** Ausschnitt je Betriebsart: point um den Tippunkt, region das Rechteck, page die ganze Seite. */
export function cropFor(request: PageRequest, page: Size, pointCrop: number): PixelRect {
	if (request.mode === 'point' && request.point) {
		return cropRectForPoint(request.point, page, pointCrop);
	}
	if (request.mode === 'region' && request.region) return cropRectForRegion(request.region, page);
	return wholePage(page);
}

export async function prepareImage(
	bytes: Buffer,
	crop: PixelRect,
	maxEdge = MODEL_MAX_EDGE
): Promise<ProviderImage> {
	const target = fitWithin({ width: crop.width, height: crop.height }, maxEdge);
	try {
		const out = await sharp(bytes, { limitInputPixels: INPUT_PIXEL_LIMIT })
			.autoOrient()
			.extract(crop)
			.resize(target.width, target.height, { fit: 'fill', kernel: 'lanczos3' })
			.flatten({ background: '#ffffff' })
			.jpeg({ quality: 85 })
			.toBuffer();
		return { bytes: out, mime: 'image/jpeg', width: target.width, height: target.height };
	} catch {
		throw errors.imageUnreadable();
	}
}
