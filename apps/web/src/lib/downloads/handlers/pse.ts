// Handler für OPDS-Quellen mit Page Streaming (T-906, FR-905, D-21).
//
// Wie der Bild-Handler: Beschreibung (hier aus pse:count), danach jede Seite einzeln über die Vorlage des
// Page-Streaming-Links, unverändert gespeichert, seitengenau fortsetzbar. Unterschied: OPDS liefert keine
// Seitenmaße. Der Handler misst jedes geladene Bild und schreibt Breite, Höhe und die Breitseiten-Kennung in
// die Seitentabelle; der Reader liest sie offline daraus (describeLocalUnit) und kennt so beim zweiten Öffnen
// den Seitenplan vollständig.
//
// Der Lesestand wird nicht verändert: Die Quelle hängt nie saveProgress an den Abruf (D-21, FR-906).

import type { UnitHandler } from '../handlers.ts';
import { createPagedHandler } from './paged.ts';

export type ImageMeasure = (blob: Blob) => Promise<{ width: number; height: number } | null>;

/** Misst ein Bild im Browser; null, wenn es sich nicht dekodieren lässt. */
export const measureInBrowser: ImageMeasure = async (blob) => {
	if (typeof createImageBitmap !== 'function') return null;
	const bitmap = await createImageBitmap(blob);
	try {
		return { width: bitmap.width, height: bitmap.height };
	} finally {
		bitmap.close();
	}
};

export function createPseHandler(measure: ImageMeasure): UnitHandler {
	return createPagedHandler({ kind: 'image', callOptions: {}, measure });
}

export const pseHandler: UnitHandler = createPseHandler(measureInBrowser);
