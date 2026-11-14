// Handler der Download-Engine je Inhaltsart (T-302, T-401, F-02).
//
// Ein Kapitel ist eine Einheit aus einzelnen Arbeitsschritten (bei Bildern und PDFs: Seiten). Der Handler
// beschreibt die Einheit, bestimmt, was noch fehlt, und holt einen Schritt. Die Engine kümmert sich um
// Warteschlange, Parallelität, Wiederholung, Pause und Anhalten. 'image' und 'pdf' (extractPdf über
// A-16/A-17, handlers/pdf.ts) laden Seitenbilder; 'epub' (handlers/epub.ts, T-507) lädt Buchseiten
// (A-30) und ihre Ressourcen (A-31) einmalig.

import type { ContentKey } from '#lib/sources/keys.ts';
import type { ContentFormat, ContentSource } from '#lib/sources/types.ts';
import type { StorageClient } from '#lib/storage/client.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import { epubHandler } from './handlers/epub.ts';
import { createPagedHandler } from './handlers/paged.ts';
import { pdfHandler } from './handlers/pdf.ts';
import { pseHandler } from './handlers/pse.ts';

export interface HandlerContext {
	source: ContentSource;
	storage: StorageClient;
	repos: Pick<Repos, 'chapters' | 'pages' | 'downloads' | 'epubResources'>;
	now(): number;
}

/** Das Ergebnis von prepare: was zu tun ist und wie ein Schritt geht. */
export interface PreparedUnit {
	/** Zahl der Schritte insgesamt (bei Bildern: Seiten). */
	total: number;
	/** Schritte, die schon lokal und unversehrt vorliegen. */
	done: number;
	/** Byte der schon vorhandenen Schritte. */
	doneBytes: number;
	/** Noch fehlende Schritte in der Reihenfolge, in der sie geladen werden. */
	missing: number[];
	/** Holt und speichert einen Schritt; gibt die geschriebenen Byte zurück. */
	run(step: number, options: { signal: AbortSignal }): Promise<number>;
}

export interface UnitHandler {
	readonly kind: ContentFormat;
	/**
	 * Lädt die Beschreibung der Einheit (A-16), legt Kapitel- und Seitenmetadaten lokal an und stellt fest,
	 * was bereits vorhanden ist (seitengenaue Wiederaufnahme).
	 */
	prepare(
		ctx: HandlerContext,
		chapterKey: ContentKey,
		options: { signal: AbortSignal }
	): Promise<PreparedUnit>;
}

/** Bild-Handler: Seiten werden einzeln über A-17 geholt und unverändert gespeichert. */
export const imageHandler: UnitHandler = createPagedHandler({ kind: 'image', callOptions: {} });

export { epubHandler, pdfHandler, pseHandler };

/** 'pse' bedient Bild-Einheiten aus OPDS-Quellen (Page Streaming, ohne Seitenmaße der Quelle, T-906). */
export type HandlerMap = Partial<Record<ContentFormat | 'pse', UnitHandler>>;

export const DEFAULT_HANDLERS: HandlerMap = {
	image: imageHandler,
	pdf: pdfHandler,
	epub: epubHandler,
	pse: pseHandler
};

/** Der Handler für eine Einheit: Bilder aus OPDS laufen über den PSE-Handler, alles andere nach Inhaltsart. */
export function selectHandler(
	handlers: HandlerMap,
	source: Pick<ContentSource, 'kind'>,
	kind: ContentFormat
): UnitHandler | undefined {
	if (kind === 'image' && source.kind === 'opds' && handlers.pse) return handlers.pse;
	return handlers[kind];
}
