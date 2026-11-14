// PDF-Handler der Download-Engine (T-401, FR-401, D-07).
//
// Ein PDF-Kapitel wird wie ein Comic seitenweise geladen: Beschreibung über A-16 und jede Seite über
// A-17, beide mit extractPdf=true. Kavita zerlegt das PDF beim ersten Abruf serverseitig; das kann
// länger dauern (Zeitlimit für diese Aufrufe: slowTimeoutMs der Quelle). Wiederaufnahme, Prüfung und
// Speicherung entsprechen dem Bild-Handler.

import type { UnitHandler } from '../handlers.ts';
import { createPagedHandler } from './paged.ts';

export const pdfHandler: UnitHandler = createPagedHandler({
	kind: 'pdf',
	callOptions: { extractPdf: true }
});
