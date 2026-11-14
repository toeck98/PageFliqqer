// Schnittstelle der Anbieter (T-703). Ein Anbieter bekommt ein fertig vorbereitetes Bild (Ausschnitt oder
// ganze Seite, verkleinert) und liefert die geparste JSON-Antwort des Modells unverändert zurück. Die
// Prüfung gegen das Schema, die Wiederholung und die Umrechnung der Koordinaten macht der Dienst.

import type { Point } from '../geometry.ts';
import type { Mode } from '../schema.ts';

export interface ProviderImage {
	/** JPEG, wie es an das Modell geht. */
	bytes: Buffer;
	mime: 'image/jpeg';
	width: number;
	height: number;
}

export interface TranslateOptions {
	mode: Mode;
	targetLang: string;
	sourceLang?: string;
	glossary: { source: string; target: string }[];
	/** Tippunkt im Bild, nur bei mode=point (Bruchteile des Bildes). */
	point?: Point;
	signal?: AbortSignal;
}

export interface TranslationProvider {
	/** Name des Adapters, z. B. "openai-compatible". */
	readonly id: string;
	readonly model: string;
	/**
	 * Gibt das geparste JSON der Modellantwort zurück (ungeprüft).
	 * Wirft ModelOutputError, wenn die Antwort kein JSON ist, und ProviderUnavailableError, wenn der
	 * Anbieter nicht erreichbar ist oder die Anfrage ablehnt.
	 */
	translatePage(image: ProviderImage, options: TranslateOptions): Promise<unknown>;
}
