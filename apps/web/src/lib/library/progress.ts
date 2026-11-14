// Fortschritt eines Kapitels für die Anzeige (FR-103). Reine Funktionen.

import type { ProgressRecord } from '#lib/storage/schema.ts';

export type ReadState = 'unread' | 'reading' | 'read';

export interface ChapterProgress {
	/** Gelesene Seiten. */
	read: number;
	total: number;
	/** 0 bis 1. */
	fraction: number;
	state: ReadState;
}

/**
 * Fortschritt aus Serverstand (pagesRead) und lokalem Lesestand. Ein lokaler Stand mit dirty-Markierung
 * ist neuer als der Server und gilt; sonst zählt der Server (die Konfliktregel selbst folgt in T-205).
 * `pageNum` des lokalen Stands ist nullbasiert: Seite n bedeutet n gelesene Seiten davor.
 */
export function chapterProgress(
	total: number,
	serverPagesRead: number,
	local?: Pick<ProgressRecord, 'pageNum' | 'dirty'>
): ChapterProgress {
	const raw = local?.dirty ? local.pageNum : serverPagesRead;
	const read = Math.max(0, Math.min(raw, total));
	if (total <= 0) return { read: 0, total: 0, fraction: 0, state: 'unread' };
	const state: ReadState = read >= total ? 'read' : read > 0 ? 'reading' : 'unread';
	return { read, total, fraction: read / total, state };
}

/** Fortschritt einer Serie oder eines Bandes aus der Summe der Kapitel. */
export function sumProgress(parts: readonly ChapterProgress[]): ChapterProgress {
	const total = parts.reduce((sum, p) => sum + p.total, 0);
	const read = parts.reduce((sum, p) => sum + p.read, 0);
	if (total <= 0) return { read: 0, total: 0, fraction: 0, state: 'unread' };
	return {
		read,
		total,
		fraction: read / total,
		state: read >= total ? 'read' : read > 0 ? 'reading' : 'unread'
	};
}
