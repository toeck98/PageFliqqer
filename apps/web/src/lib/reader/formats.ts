// Inhaltsarten im seitenweisen Reader (T-401, FR-401, FR-402, D-07).
//
// Der Bild-Reader zeigt Comics, Manga und PDFs. PDFs laufen über denselben Weg wie Bilder, nur mit
// extractPdf=true (Kavita zerlegt das PDF serverseitig in Seitenbilder). Dieses Modul bündelt, was vom
// Format abhängt: ob ein Format im Bild-Reader läuft, ob extractPdf nötig ist, welche Voreinstellungen
// gelten und wie eine Einheit so beschrieben wird, dass auch ein unbekanntes PDF richtig geladen wird.

import type { ContentKey } from '#lib/sources/keys.ts';
import type {
	CallOptions,
	ContentFormat,
	ContentSource,
	PdfOptions,
	ReadableUnit
} from '#lib/sources/types.ts';
import type { ReaderPrefs } from './prefs.ts';

/** True für Inhaltsarten, die als Seitenbilder gelesen werden: 'image' und 'pdf' (nicht 'epub'). */
export function isPagedImageFormat(format: ContentFormat | undefined): format is 'image' | 'pdf' {
	return format === 'image' || format === 'pdf';
}

export function isPdfFormat(format: ContentFormat | undefined): format is 'pdf' {
	return format === 'pdf';
}

/** Optionen für describeUnit und fetchPage: PDFs brauchen extractPdf=true (D-07). */
export function pdfOptionsFor(format: ContentFormat | undefined): PdfOptions {
	return isPdfFormat(format) ? { extractPdf: true } : {};
}

/**
 * Voreinstellungen für PDFs (FR-402): Einpassen in die Breite und Einzelseite. Sie liegen über den
 * allgemeinen Vorgaben und über Bibliotheks- und globalen Werten, aber unter allem, was für die Serie
 * (oder die Leseliste) gespeichert ist. Gespeichert werden nur ausdrücklich geänderte Werte; wer also
 * nur die Richtung ändert, behält Breite und Einzelseite.
 */
export const PDF_DEFAULT_PREFS: Pick<ReaderPrefs, 'fit' | 'layout'> = {
	fit: 'width',
	layout: 'single'
};

/** Formatabhängige Voreinstellungen (leer für Bilder). */
export function formatDefaultPrefs(format: ContentFormat | undefined): Partial<ReaderPrefs> {
	return isPdfFormat(format) ? { ...PDF_DEFAULT_PREFS } : {};
}

export interface DescribeForReaderOptions extends CallOptions {
	includeDimensions?: boolean;
	/** Format, das schon bekannt ist (lokaler Katalog); bei 'pdf' geht die erste Anfrage mit extractPdf. */
	knownFormat?: ContentFormat;
	/** Wird aufgerufen, sobald klar ist, dass es ein PDF ist (für den Ladehinweis). */
	onPdf?: () => void;
}

/**
 * Beschreibt eine Einheit für den Reader. Ist das Format vorab bekannt, geht extractPdf gleich mit.
 * Stellt sich erst aus der Antwort heraus, dass es ein PDF ist, wird die Beschreibung mit extractPdf
 * noch einmal geholt, weil Kavita Seitenzahl und Maße sonst nicht für die Seitenbilder liefert.
 */
export async function describeForReader(
	source: Pick<ContentSource, 'describeUnit'>,
	chapterKey: ContentKey,
	options: DescribeForReaderOptions = {}
): Promise<ReadableUnit> {
	const { knownFormat, onPdf, ...call } = options;
	const known = isPdfFormat(knownFormat);
	if (known) onPdf?.();
	const first = await source.describeUnit(chapterKey, { ...call, ...pdfOptionsFor(knownFormat) });
	if (known || !isPdfFormat(first.format)) return first;
	onPdf?.();
	return source.describeUnit(chapterKey, { ...call, extractPdf: true });
}
